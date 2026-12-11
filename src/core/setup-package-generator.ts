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
  const userGuideHtml = generateUserGuideHtml(analysis, device, compatibility, selectedRequirements, securityAudit);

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

  const setupFolder = root.folder('setup')!;
  setupFolder.file('REQUIREMENTS.json', JSON.stringify(requirementsManifest, null, 2));

  if (isUnix) {
    const unix = generateUnixScripts(analysis, device, selectedRequirements);
    root.file(unix.runFilename, unix.runScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
    setupFolder.file('install.sh', unix.installHelperScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
    setupFolder.file('verify.sh', unix.verifyHelperScript.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
  } else {
    const { setupBat: _unused, installPs1, configurePs1 } = generateSetupScripts(analysis, selectedRequirements);
    const { verifyBat: _unusedVerify, verifyPs1 } = generateVerifyScripts(analysis, selectedRequirements);
    const runBat = generateLaunchScript(analysis, selectedRequirements);

    root.file('RUN.bat', runBat.replace(/\r?\n/g, '\r\n'));

    const encodePs1 = (content: string) => {
      const crlf = content.replace(/\r?\n/g, '\r\n');
      return crlf.startsWith('\uFEFF') ? crlf : `\uFEFF${crlf}`;
    };

    setupFolder.file('install.ps1', encodePs1(installPs1));
    setupFolder.file('configure.ps1', encodePs1(configurePs1));
    setupFolder.file('verify.ps1', encodePs1(verifyPs1));
  }

  const runEntry = device.os === 'macos' ? 'RUN.command' : device.os === 'linux' ? 'RUN.sh' : 'RUN.bat';
  const auditSection = securityAudit
    ? `\n## Trust & Security Audit\n- **Trust Score:** ${securityAudit.trustScore}/100 (${securityAudit.riskLevel.toUpperCase()} Risk)\n- **Findings:** ${securityAudit.findings.length} item(s) — see \`SECURITY-AUDIT.md\` for full details.\n`
    : '';

  const packageReadme = `# RepoReady Setup Package: ${analysis.repo.fullName}

Pinned Commit: \`${analysis.repo.commitSha}\`

## Quick Start
1. Extract this entire ZIP archive to a folder.
2. ${device.os === 'linux' ? `Run \`chmod +x ${runEntry} && ./${runEntry}\`` : `Double-click \`${runEntry}\``} to automatically install missing dependencies, verify your environment, and launch the project.
3. Subsequent runs of \`${runEntry}\` detect \`setup/.setup-complete\`, skip redundant setup, and go straight to quick verification and launch (delete \`setup/.setup-complete\` if you ever want to re-run setup).

For detailed instructions, open \`USER-GUIDE.html\` in your browser.
${auditSection}
## macOS Note
If macOS Gatekeeper blocks your first double-click on an unsigned \`.command\` file, right-click \`RUN.command\` and choose **Open** once. Once opened, quarantine flags on sibling scripts in this folder are cleared automatically.
`;

  root.file('README.md', packageReadme);
  root.file('USER-GUIDE.html', userGuideHtml);
  if (securityAudit) {
    root.file('SECURITY-AUDIT.md', generateSecurityAuditMarkdown(analysis, securityAudit));
  }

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
      const isShellScript = safePath.endsWith('.sh') || safePath.endsWith('.command');
      if (isShellScript) {
        const text = await entry.async('string');
        projectFolder.file(safePath, text.replace(/\r\n/g, '\n'), { unixPermissions: '755' });
      } else {
        const content = await entry.async('uint8array');
        projectFolder.file(safePath, content);
      }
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
