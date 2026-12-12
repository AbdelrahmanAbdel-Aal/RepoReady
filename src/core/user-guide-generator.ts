import type {
  CompatibilityReport,
  DetectedRequirement,
  DeviceInfo,
  RepositoryAnalysis,
  SecurityAuditReport,
} from '../types';
import { formatDeviceLabel } from './device-detection';
import { localizeNextStepsForOs } from './repo-archetype';
import { formatRiskLabel } from './security-scanner';
import { sanitizeFolderName } from './security-validator';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateUserGuideHtml(
  analysis: RepositoryAnalysis,
  device: DeviceInfo,
  compatibility: CompatibilityReport,
  _selectedRequirements: DetectedRequirement[],
  securityAudit?: SecurityAuditReport
): string {
  const safeRepoName = sanitizeFolderName(analysis.repo.repo);
  const platformName = device.os === 'macos' ? 'macOS' : device.os === 'linux' ? 'Linux' : 'Windows';
  const launcherName =
    device.os === 'macos'
      ? `Start ${safeRepoName}.app`
      : device.os === 'linux'
        ? `START-${safeRepoName}.desktop`
        : `START-${safeRepoName}.bat`;

  const riskLabel = securityAudit ? formatRiskLabel(securityAudit.riskLevel) : 'Safe';
  const riskClass =
    !securityAudit || securityAudit.riskLevel === 'low'
      ? 'pill-safe'
      : securityAudit.riskLevel === 'moderate'
        ? 'pill-medium'
        : 'pill-danger';

  const officialSourceRows = securityAudit?.officialSources.length
    ? securityAudit.officialSources
        .map((s) => {
          const pkgId =
            device.os === 'macos'
              ? s.macosBrew ?? s.npmGlobalPackage ?? 'Official site'
              : device.os === 'linux'
                ? s.linuxPackages ?? s.npmGlobalPackage ?? 'Official site'
                : s.windowsWinget ?? s.npmGlobalPackage ?? 'Official site';
          return `<li><strong>${escapeHtml(s.name)}</strong>: <code>${escapeHtml(pkgId)}</code> (${s.verified ? 'Verified Official Source' : 'Official Website'})</li>`;
        })
        .join('\n')
    : '<li>No third-party runtime packages required.</li>';

  const riskMessage =
    !securityAudit || securityAudit.riskLevel === 'low'
      ? 'Verified official sources · No malicious scripts detected'
      : securityAudit.riskLevel === 'moderate'
        ? 'Minor configuration warnings · Safe for standard local use'
        : 'High-risk patterns detected · Review the full security report before running';

  const localizedNextSteps = localizeNextStepsForOs(
    analysis.nextSteps ?? [],
    analysis,
    device.os
  );

  const nextStepsCardHtml =
    localizedNextSteps.length > 0
      ? `
  <div class="card next-steps">
    <h2>Next Steps for This Project</h2>
    <ul>
      ${localizedNextSteps
        .map((step) => {
          const items = step.actionItems?.length
            ? `<div>${step.actionItems.map((a) => `<code>${escapeHtml(a)}</code>`).join(' · ')}</div>`
            : '';
          return `<li><strong>${escapeHtml(step.title)}:</strong> ${escapeHtml(step.description)}${items}</li>`;
        })
        .join('\n      ')}
    </ul>
  </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>RepoReady Guide — ${escapeHtml(analysis.repo.fullName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 820px; margin: 36px auto; padding: 0 20px; line-height: 1.6; color: #e6edf3; background: #0d1117; }
    h1, h2, h3 { color: #f0f6fc; margin-top: 0; }
    a { color: #58a6ff; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 12px; padding: 20px; margin: 16px 0; }
    .hero { background: linear-gradient(135deg, #161b22 0%, #132238 100%); border: 1px solid #2f81f7; }
    .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #1f6feb33; color: #79c0ff; border: 1px solid #1f6feb66; margin-right: 6px; }
    .pill-safe { background: #23863633; color: #3fb950; border-color: #23863688; }
    .pill-medium { background: #9e6a0333; color: #d29922; border-color: #9e6a0388; }
    .pill-danger { background: #da363333; color: #f85149; border-color: #da363388; }
    .launcher-box { background: #0d1117; border: 1px solid #30363d; border-radius: 8px; padding: 12px 14px; font-size: 15px; font-weight: 600; color: #f0f6fc; margin: 10px 0; }
    .folder-box { background: #0d1117; border: 1px solid #30363d; border-radius: 8px; padding: 12px 16px; margin-top: 14px; }
    .folder-box ul { margin: 6px 0 0 0; padding-left: 18px; }
    .next-steps { border-color: #d2992288; background: linear-gradient(135deg, #161b22 0%, #221d14 100%); }
    .next-steps ul { margin: 8px 0 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 8px; }
    code { background: #0d1117; padding: 2px 6px; border-radius: 5px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; border: 1px solid #30363d; }
  </style>
</head>
<body>
  <div class="card">
    <div style="margin-bottom: 10px;">
      <span class="pill">RepoReady Welcome Dashboard</span>
      <span class="pill">${escapeHtml(platformName)}</span>
      <span class="pill ${riskClass}">Security Check: ${escapeHtml(riskLabel)}</span>
    </div>
    <h1>${escapeHtml(analysis.repo.fullName)}</h1>
    <p>${escapeHtml(analysis.purpose)}</p>
    <p><strong>Source:</strong> <a href="${escapeHtml(analysis.repo.htmlUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(analysis.repo.htmlUrl)}</a> · <strong>Commit:</strong> <code>${escapeHtml(analysis.repo.commitSha.slice(0, 10))}</code> · <strong>Target Device:</strong> ${escapeHtml(formatDeviceLabel(device))} (${escapeHtml(compatibility.level)})</p>
  </div>

  <div class="card hero">
    <h2>1-Step Launch</h2>
    <p>Extract this entire ZIP folder, then double-click:</p>
    <div class="launcher-box">${escapeHtml(launcherName)}</div>
    <p>On your first run, RepoReady automatically installs dependencies, verifies your environment, and opens the project. <strong>Repeat runs skip setup and launch immediately.</strong>${device.os === 'macos' ? ' <em>macOS tip:</em> if Gatekeeper prompts on the first click, right-click <code>' + escapeHtml(launcherName) + '</code> &rarr; <strong>Open</strong> once.' : ''}</p>
    <div class="folder-box">
      <strong>What's inside this folder?</strong>
      <ul>
        <li><code>${escapeHtml(launcherName)}</code> &mdash; Your one-click launcher to set up and start the app.</li>
        <li><code>USER-GUIDE.html</code> &mdash; This welcome and security overview page.</li>
        <li><code>${escapeHtml(safeRepoName)}/</code> folder &mdash; Contains the project's source files. You don't need to open this folder if you just want to run the app.</li>
      </ul>
    </div>
  </div>
${nextStepsCardHtml}
  <div class="card">
    <h2>Security &amp; Official Sources</h2>
    <p><span class="pill ${riskClass}">${escapeHtml(riskLabel)}</span> ${escapeHtml(riskMessage)}</p>
    <h3>Verified Official Package Managers (${escapeHtml(platformName)})</h3>
    <ul>${officialSourceRows}</ul>
    <p style="color:#8b949e;font-size:12px;margin-bottom:0;">For technical details and dependency advisories, see <code>${escapeHtml(safeRepoName)}/_repoready/SECURITY-AUDIT.md</code> or click <strong>Export Security Report</strong> in the RepoReady extension.</p>
  </div>

  <footer style="margin-top:24px;padding-top:14px;border-top:1px solid #21262d;color:#8b949e;font-size:12px;text-align:center;">
    Generated by <a href="https://github.com/AbdelrahmanAbdel-Aal/RepoReady" target="_blank" rel="noopener noreferrer" style="color:#8b949e;text-decoration:underline;">RepoReady</a> · Enjoyed this setup? Support the open-source project with a <a href="https://github.com/AbdelrahmanAbdel-Aal/RepoReady" target="_blank" rel="noopener noreferrer" style="color:#8b949e;text-decoration:underline;">⭐ on GitHub</a>
  </footer>
</body>
</html>
`;
}
