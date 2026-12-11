import type { CompatibilityReport, DeviceInfo, DetectedRequirement, RepositoryAnalysis, SecurityAuditReport } from '../types';
import { formatDeviceLabel } from './device-detection';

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
  selectedRequirements: DetectedRequirement[],
  securityAudit?: SecurityAuditReport
): string {
  const reqRows = selectedRequirements.length
    ? selectedRequirements
        .map(
          (r) => `<tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td>${escapeHtml(r.requiredVersion ?? r.recommendedVersion ?? 'Latest compatible')}</td>
            <td>${escapeHtml(r.status)}</td>
            <td>${escapeHtml(r.evidence.map((e) => e.sourceFile).join(', '))}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="4">No external software runtime required.</td></tr>';

  const accountsHtml = analysis.accountsAndKeys.length
    ? `<ul>${analysis.accountsAndKeys.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul>`
    : '<p>No external API keys or paid accounts were detected in the repository files.</p>';

  const manualStepsHtml = analysis.manualSteps.length
    ? `<ol>${analysis.manualSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`
    : '<p>No extra manual configuration steps were detected beyond running setup.</p>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>User Guide — ${escapeHtml(analysis.repo.fullName)} | RepoReady</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0d1117; color: #e6edf3; line-height: 1.6; max-width: 860px; margin: 0 auto; padding: 32px 20px; }
    h1, h2 { color: #ffffff; border-bottom: 1px solid #30363d; padding-bottom: 8px; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 18px 20px; margin: 16px 0; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #1f6feb33; color: #58a6ff; border: 1px solid #1f6feb; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { text-align: left; padding: 10px; border-bottom: 1px solid #30363d; font-size: 14px; }
    th { color: #8b949e; }
    code { background: #0d1117; padding: 2px 6px; border-radius: 4px; border: 1px solid #30363d; font-size: 13px; }
    a { color: #58a6ff; }
  </style>
</head>
<body>
  <h1>${escapeHtml(analysis.repo.fullName)} — Beginner User Guide</h1>
  <p><span class="badge">Project Type: ${escapeHtml(analysis.projectType)}</span> <span class="badge">Target Device: ${escapeHtml(formatDeviceLabel(device))}</span> <span class="badge">Status: ${escapeHtml(compatibility.summary)}</span></p>

  <div class="card">
    <h2>1. What This Project Does</h2>
    <p>${escapeHtml(analysis.purpose)}</p>
    <p><strong>Source Repository:</strong> <a href="${escapeHtml(analysis.repo.htmlUrl)}">${escapeHtml(analysis.repo.htmlUrl)}</a> (Pinned commit: <code>${escapeHtml(analysis.repo.commitSha.slice(0, 10))}</code>)</p>
  </div>

  <div class="card">
    <h2>2. What You Need</h2>
    <table>
      <thead><tr><th>Software</th><th>Version</th><th>Type</th><th>Detected From</th></tr></thead>
      <tbody>${reqRows}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>3. How to Install and Start (${escapeHtml(device.os === 'macos' ? 'macOS' : device.os === 'linux' ? 'Linux' : 'Windows')})</h2>
    <ol>
      <li>Make sure you have <strong>extracted</strong> the entire ZIP folder (do not run files directly from inside the ZIP preview).</li>
      ${
        device.os === 'macos'
          ? `<li>Double-click <code>RUN.command</code> (or run <code>chmod +x RUN.command &amp;&amp; ./RUN.command</code> in Terminal). On your first run, if macOS Gatekeeper warns about an unsigned script, right-click <code>RUN.command</code> → <strong>Open</strong> once.</li>
      <li>On the first run, <code>RUN.command</code> installs missing dependencies, verifies your environment, and launches the project. Subsequent runs skip setup automatically via <code>setup/.setup-complete</code>.</li>`
          : device.os === 'linux'
            ? `<li>Open a terminal in the extracted folder and run <code>chmod +x RUN.sh &amp;&amp; ./RUN.sh</code>.</li>
      <li>On the first run, <code>RUN.sh</code> installs missing dependencies, verifies your environment, and launches the project. Subsequent runs skip setup automatically via <code>setup/.setup-complete</code>.</li>`
            : `<li>Double-click <code>RUN.bat</code>. Review the listed installation actions and approve them to continue.</li>
      <li>On the first run, <code>RUN.bat</code> installs missing dependencies, refreshes your PATH, verifies your environment, and launches the project. Subsequent runs skip setup automatically via <code>setup\\.setup-complete</code>.</li>`
      }
    </ol>
  </div>

  ${
    securityAudit
      ? `<div class="card">
    <h2>4. Trust &amp; Security Audit Summary</h2>
    <p><strong>Trust Score:</strong> ${securityAudit.trustScore}/100 (${escapeHtml(securityAudit.riskLevel.toUpperCase())} Risk) · <strong>Findings:</strong> ${securityAudit.findings.length} item(s). See <code>SECURITY-AUDIT.md</code> for full details.</p>
  </div>`
      : ''
  }

  <div class="card">
    <h2>${securityAudit ? '5' : '4'}. Accounts, API Keys &amp; Manual Steps</h2>
    ${accountsHtml}
    ${manualStepsHtml}
  </div>

  <div class="card">
    <h2>${securityAudit ? '6' : '5'}. Common Errors &amp; Quick Fixes</h2>
    <ul>
      <li><strong>Re-running setup:</strong> Delete <code>setup/.setup-complete</code> and run <code>${device.os === 'macos' ? 'RUN.command' : device.os === 'linux' ? 'RUN.sh' : 'RUN.bat'}</code> again to force a full reinstall.</li>
      <li><strong>Windows SmartScreen / macOS Gatekeeper:</strong> Scripts generated locally are unsigned. On Windows, unblock the ZIP in Properties before extracting; on macOS, right-click <code>RUN.command</code> → <strong>Open</strong> once.</li>
      <li><strong>Missing API key or login:</strong> Check <code>project/.env</code> and the account section above; RepoReady never asks for or stores your private credentials.</li>
    </ul>
  </div>

  <p style="color:#8b949e;font-size:12px;">Generated locally by RepoReady. GitHub repositories are third-party code — always review scripts before approving system installations.</p>
</body>
</html>
`;
}
