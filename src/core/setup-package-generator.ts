import JSZip from 'jszip';
import type {
  CompatibilityReport,
  DetectedRequirement,
  DeviceInfo,
  RepositoryAnalysis,
} from '../types';
import { getPinnedZipArchiveUrl, normalizeGitHubToken } from './github-client';
import { sanitizeFolderName, sanitizeZipEntryPath } from './security-validator';
import { generateSetupScripts } from './script-generators/setup-generator';
import { generateVerifyScripts } from './script-generators/verify-generator';
import { generateLaunchScript } from './script-generators/launch-generator';
import { generateUnixScripts } from './script-generators/unix-script-generator';
import { generateUserGuideHtml } from './user-guide-generator';

export interface GeneratedPackageResult {
  blob: Blob;
  filename: string;
  includedRepoFiles: number;
  skippedUnsafeFiles: number;
  repoDownloadWarning?: string;
}

export async function buildCompleteSetupPackage(
  analysis: RepositoryAnalysis,
  device: DeviceInfo,
  compatibility: CompatibilityReport,
  selectedRequirements: DetectedRequirement[],
  fetchRepoZip: (url: string, init?: RequestInit) => Promise<ArrayBuffer> = async (url, init) => {
    const res = await fetch(url, init);
    if (!res.ok) throw new Error(`Failed to download repository archive (${res.status})`);
    return res.arrayBuffer();
  },
  githubToken?: string
): Promise<GeneratedPackageResult> {
  const safeRepoName = sanitizeFolderName(analysis.repo.repo);
  const rootFolder = `RepoReady-${safeRepoName}`;
  const outZip = new JSZip();
  const root = outZip.folder(rootFolder)!;

  const isUnix = device.os === 'macos' || device.os === 'linux';
  const userGuideHtml = generateUserGuideHtml(analysis, device, compatibility, selectedRequirements);

  const requirementsManifest = {
    generatedBy: 'RepoReady 1.0.0',
    generatedAt: new Date().toISOString(),
    repository: analysis.repo,
    device,
    compatibility,
    projectType: analysis.projectType,
    isExecutable: analysis.isExecutable,
    selectedRequirements: selectedRequirements.map((r) => ({
      softwareId: r.softwareId,
      name: r.name,
      status: r.status,
      requiredVersion: r.requiredVersion,
      recommendedVersion: r.recommendedVersion,
      evidence: r.evidence,
    })),
    envVariables: analysis.envVariables,
    mcpConfigs: analysis.mcpConfigs,
    securityWarnings: analysis.securityWarnings,
  };

  if (isUnix) {
    const unix = generateUnixScripts(analysis, device, selectedRequirements);
    root.file(`1-SETUP${unix.extension}`, unix.setupScript, { unixPermissions: '755' });
    root.file(`2-VERIFY${unix.extension}`, unix.verifyScript, { unixPermissions: '755' });
    root.file(`3-START${unix.extension}`, unix.startScript, { unixPermissions: '755' });
  } else {
    const { setupBat, installPs1, configurePs1 } = generateSetupScripts(analysis, selectedRequirements);
    const { verifyBat, verifyPs1 } = generateVerifyScripts(analysis, selectedRequirements);
    const startBat = generateLaunchScript(analysis, selectedRequirements);

    root.file('1-SETUP.bat', setupBat);
    root.file('2-VERIFY.bat', verifyBat);
    root.file('3-START.bat', startBat);

    const setupFolder = root.folder('setup')!;
    setupFolder.file('install.ps1', installPs1);
    setupFolder.file('configure.ps1', configurePs1);
    setupFolder.file('verify.ps1', verifyPs1);
  }

  root.file('USER-GUIDE.html', userGuideHtml);
  root.file('REQUIREMENTS.json', JSON.stringify(requirementsManifest, null, 2));

  const projectFolder = root.folder('project')!;
  let includedRepoFiles = 0;
  let skippedUnsafeFiles = 0;
  let repoDownloadWarning: string | undefined;

  const cleanToken = normalizeGitHubToken(githubToken);

  try {
    const archiveUrl = getPinnedZipArchiveUrl(
      analysis.repo.owner,
      analysis.repo.repo,
      analysis.repo.commitSha,
      cleanToken
    );
    const fetchInit: RequestInit | undefined = cleanToken
      ? {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${cleanToken}`,
          },
        }
      : undefined;
    const buffer = await fetchRepoZip(archiveUrl, fetchInit);
    const sourceZip = await JSZip.loadAsync(buffer);

    for (const [rawPath, entry] of Object.entries(sourceZip.files)) {
      if (entry.dir) continue;
      // GitHub archives wrap files in "<repo>-<sha>/..." — strip the top wrapper directory
      const slashIdx = rawPath.indexOf('/');
      const stripped = slashIdx >= 0 ? rawPath.slice(slashIdx + 1) : rawPath;
      const safePath = sanitizeZipEntryPath(stripped);
      if (!safePath) {
        skippedUnsafeFiles++;
        continue;
      }
      const content = await entry.async('uint8array');
      projectFolder.file(safePath, content);
      includedRepoFiles++;
    }
  } catch (err) {
    repoDownloadWarning =
      err instanceof Error
        ? `Could not bundle repository source files automatically (${err.message}). Download the repository ZIP separately and extract it into the project/ folder.`
        : 'Could not bundle repository source files automatically.';
    projectFolder.file(
      'DOWNLOAD-REPO-README.txt',
      `Download the pinned source code from:
${getPinnedZipArchiveUrl(analysis.repo.owner, analysis.repo.repo, analysis.repo.commitSha)}
and extract its contents into this project/ folder.
`
    );
  }

  const blob = await outZip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    ...(isUnix ? { platform: 'UNIX' as const } : {}),
  });
  const osSuffix = device.os === 'unknown' ? 'windows' : device.os;
  return {
    blob,
    filename: `${rootFolder}-${osSuffix}.zip`,
    includedRepoFiles,
    skippedUnsafeFiles,
    repoDownloadWarning,
  };
}
