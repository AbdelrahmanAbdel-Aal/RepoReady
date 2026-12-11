import JSZip from 'jszip';
import type {
  CompatibilityReport,
  DetectedRequirement,
  DeviceInfo,
  RepositoryAnalysis,
  SecurityAuditReport,
} from '../types';
import { getPinnedZipArchiveUrl, normalizeGitHubToken } from './github-client';
import { sanitizeFolderName, sanitizeZipEntryPath } from './security-validator';
import { generateSecurityAuditMarkdown } from './security-scanner';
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
  githubToken?: string,
  securityAudit?: SecurityAuditReport
): Promise<GeneratedPackageResult> {
  const safeRepoName = sanitizeFolderName(analysis.repo.repo);
  const rootFolder = `RepoReady-${safeRepoName}`;
  const outZip = new JSZip();
  const root = outZip.folder(rootFolder)!;

  const isUnix = device.os === 'macos' || device.os === 'linux';
  const requireConfirm = securityAudit?.riskLevel === 'high';
  const userGuideHtml = generateUserGuideHtml(
    analysis,
    device,
    compatibility,
    selectedRequirements,
    securityAudit
  );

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

  // 3-item root: 1) Launcher, 2) USER-GUIDE.html, 3) <repo>/ (with <repo>/_repoready/)
  const repoFolder = root.folder(safeRepoName)!;
  const rrFolder = repoFolder.folder('_repoready')!;
  rrFolder.file('REQUIREMENTS.json', JSON.stringify(requirementsManifest, null, 2));
  if (securityAudit) {
    rrFolder.file('SECURITY-AUDIT.md', generateSecurityAuditMarkdown(analysis, securityAudit));
  }

  if (device.os === 'macos') {
    const unix = generateUnixScripts(analysis, device, selectedRequirements, requireConfirm);
    const appFolder = root.folder(unix.macAppBundleName!)!;
    const contentsFolder = appFolder.folder('Contents')!;
    contentsFolder.file('Info.plist', unix.macInfoPlist!);
    contentsFolder.folder('MacOS')!.file('run', unix.macAppRunner!, { unixPermissions: '755' });
    contentsFolder.folder('Resources')!.file('AppIcon.icns', unix.macAppIcon!);

    rrFolder.file('run.sh', unix.runScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
    rrFolder.file('install.sh', unix.installHelperScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
    rrFolder.file('verify.sh', unix.verifyHelperScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
  } else if (device.os === 'linux') {
    const unix = generateUnixScripts(analysis, device, selectedRequirements, requireConfirm);
    root.file(unix.linuxDesktopFilename!, unix.linuxDesktopEntry!.replace(/\r\n/g, '\n'), { unixPermissions: '755' });

    rrFolder.file('run.sh', unix.runScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
    rrFolder.file('install.sh', unix.installHelperScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
    rrFolder.file('verify.sh', unix.verifyHelperScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
  } else {
    const { installPs1, configurePs1, runInstallPs1 } = generateSetupScripts(analysis, selectedRequirements, requireConfirm);
    const { verifyPs1 } = generateVerifyScripts(analysis, selectedRequirements);
    const startBat = generateLaunchScript(analysis, selectedRequirements, requireConfirm);

    root.file(`START-${safeRepoName}.bat`, startBat.replace(/\r?\n/g, '\r\n'));

    const encodePs1 = (content: string) => {
      const crlf = content.replace(/\r?\n/g, '\r\n');
      return crlf.startsWith('\uFEFF') ? crlf : `\uFEFF${crlf}`;
    };

    rrFolder.file('install.ps1', encodePs1(installPs1));
    rrFolder.file('configure.ps1', encodePs1(configurePs1));
    rrFolder.file('verify.ps1', encodePs1(verifyPs1));
    rrFolder.file('run-install.ps1', encodePs1(runInstallPs1));
  }

  root.file('USER-GUIDE.html', userGuideHtml);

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
      const isShellScript = safePath.endsWith('.sh') || safePath.endsWith('.command');
      if (isShellScript) {
        const text = await entry.async('string');
        repoFolder.file(safePath, text.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
      } else {
        const content = await entry.async('uint8array');
        repoFolder.file(safePath, content);
      }
      includedRepoFiles++;
    }
  } catch (err) {
    repoDownloadWarning =
      err instanceof Error
        ? `Could not bundle repository source files automatically (${err.message}). Download the repository ZIP separately and extract it into the ${safeRepoName}/ folder.`
        : 'Could not bundle repository source files automatically.';
    repoFolder.file(
      'DOWNLOAD-REPO-README.txt',
      `Download the pinned source code from:
${getPinnedZipArchiveUrl(analysis.repo.owner, analysis.repo.repo, analysis.repo.commitSha)}
and extract its contents into this ${safeRepoName}/ folder.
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
