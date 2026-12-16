import { describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import JSZip from 'jszip';
import { analyzeRepositorySnapshot } from '../src/core/repository-analyzer';
import { evaluateLaunchReadiness } from '../src/core/repo-archetype';
import { evaluateCompatibility } from '../src/core/compatibility-engine';
import { buildCompleteSetupPackage } from '../src/core/setup-package-generator';
import { generateLaunchScript, formatLaunchCommand } from '../src/core/script-generators/launch-generator';
import { generateUserGuideHtml } from '../src/core/user-guide-generator';
import type { SecurityAuditReport } from '../src/types';

function getTopLevelItems(zip: JSZip, prefix: string): string[] {
  const items = new Set<string>();
  for (const key of Object.keys(zip.files)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    if (!rest) continue;
    const firstSegment = rest.split('/')[0];
    if (firstSegment) items.add(firstSegment);
  }
  return Array.from(items).sort();
}

const sampleSafeAudit: SecurityAuditReport = {
  trustScore: 92,
  riskLevel: 'low',
  categoryScores: { cve: 25, scriptSafety: 30, hygiene: 22, provenance: 15 },
  osvStatus: 'checked',
  osvQueriedCount: 2,
  osvVulnerabilityCount: 0,
  findings: [],
  officialSources: [
    {
      softwareId: 'nodejs',
      name: 'Node.js',
      windowsWinget: 'OpenJS.NodeJS.LTS',
      macosBrew: 'node',
      linuxPackages: 'nodejs npm',
      officialPage: 'https://nodejs.org/',
      verified: true,
    },
  ],
  hasLockfile: true,
  auditedAt: '2026-12-11T00:00:00Z',
};

describe('package-generators', () => {
  it('generates a clean 3-item Windows ZIP package with _repoready helpers, PSParser check, and upgraded USER-GUIDE.html', async () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'agilebotanist',
        repo: 'lit-review-starter',
        fullName: 'agilebotanist/lit-review-starter',
        description: 'AI literature review workflow',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/agilebotanist/lit-review-starter',
        stars: 50,
        topics: [],
        sizeKb: 50,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'README.md', type: 'blob' }, { path: 'uv.lock', type: 'blob' }],
      truncatedTree: false,
      files: {
        'README.md': 'Requires Node.js 18+, uv, Codex or Claude Code, and paper-search MCP.',
      },
      releasesCount: 0,
    });

    const device = {
      os: 'windows' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: false,
    };
    const compat = evaluateCompatibility(analysis, device);
    const selected = analysis.requirements.filter((r) => r.selected);

    // Mock a GitHub archive containing one safe file and one Zip Slip attempt
    const mockZip = new JSZip();
    mockZip.file('lit-review-starter-abcdef/README.md', '# Hello');
    mockZip.file('lit-review-starter-abcdef/..\\..\\evil.bat', 'echo bad');
    const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });

    const pkg = await buildCompleteSetupPackage(
      analysis,
      device,
      compat,
      selected,
      async () => mockBuf,
      undefined,
      sampleSafeAudit
    );
    expect(pkg.filename).toBe('RepoReady-lit-review-starter-windows.zip');
    expect(pkg.includedRepoFiles).toBe(1);
    expect(pkg.skippedUnsafeFiles).toBe(1);

    const outZip = await JSZip.loadAsync(await pkg.blob.arrayBuffer());
    const topItems = getTopLevelItems(outZip, 'RepoReady-lit-review-starter/');
    expect(topItems).toEqual([
      'START-lit-review-starter.bat',
      'USER-GUIDE.html',
      'lit-review-starter',
    ]);

    const startBat = await outZip.file('RepoReady-lit-review-starter/START-lit-review-starter.bat')!.async('string');
    const userGuideHtml = await outZip.file('RepoReady-lit-review-starter/USER-GUIDE.html')!.async('string');
    const installPs1 = await outZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/install.ps1')!.async('string');
    const configurePs1 = await outZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/configure.ps1')!.async('string');
    const verifyPs1 = await outZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/verify.ps1')!.async('string');
    const runInstallPs1 = await outZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/run-install.ps1')!.async('string');
    const reqJson = outZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/REQUIREMENTS.json');
    const secAuditMd = await outZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/SECURITY-AUDIT.md')!.async('string');

    expect(reqJson).not.toBeNull();
    expect(secAuditMd).toContain('Safe (92/100)');

    expect(installPs1.startsWith('\uFEFF')).toBe(true);
    expect(configurePs1.startsWith('\uFEFF')).toBe(true);
    expect(verifyPs1.startsWith('\uFEFF')).toBe(true);
    expect(runInstallPs1.startsWith('\uFEFF')).toBe(true);
    expect(installPs1).toContain('\r\n');
    expect(verifyPs1).toContain('\r\n');
    expect(runInstallPs1).toContain('\r\n');

    if (process.platform === 'win32') {
      const tmpDir = mkdtempSync(join(tmpdir(), 'repoready-ps-'));
      try {
        for (const [name, content] of [
          ['install.ps1', installPs1],
          ['configure.ps1', configurePs1],
          ['verify.ps1', verifyPs1],
          ['run-install.ps1', runInstallPs1],
        ] as const) {
          const filePath = join(tmpDir, name);
          writeFileSync(filePath, content, 'utf8');
          const out = execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `$errs = $null; $null = [System.Management.Automation.PSParser]::Tokenize((Get-Content -Raw -LiteralPath '${filePath.replace(/'/g, "''")}'), [ref]$errs); if ($errs.Count -gt 0) { $errs | ForEach-Object { Write-Error $_.Message }; exit 1 }`,
            ],
            { encoding: 'utf8' }
          );
          expect(out).toBeDefined();
        }
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    expect(startBat).toContain('set "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"');
    expect(startBat).toContain('set "LOG_FILE=%RR_DIR%\\install.log"');
    expect(startBat).toContain('%~dp0lit-review-starter\\_repoready\\run-install.ps1');
    expect(startBat).not.toContain('%  Installing dependencies');
    expect(runInstallPs1).toContain('Start-Process');
    expect(runInstallPs1).toContain('$Proc.WaitForExit()');
    expect(runInstallPs1).toContain('$ExitCode = if ($null -eq $Proc.ExitCode) { 0 } else { [int]$Proc.ExitCode }');
    expect(runInstallPs1).toContain('[Console]::Write([char]13');
    expect(runInstallPs1).toContain('[####################] 100%  Dependencies installed!');
    expect(startBat).toContain('< nul');
    expect(startBat).toContain('[1/3] Preparing environment for lit-review-starter...');
    expect(startBat).toContain('[2/3] Installing project dependencies ^(this happens only once^)...');
    expect(startBat).toContain('[3/3] Starting lit-review-starter and opening your browser...');
    expect(startBat).toContain('set "RR_DIR=%REPO_DIR%\\_repoready"');
    expect(startBat).toContain('%RR_DIR%\\verify.ps1');
    expect(startBat).toContain('%RR_DIR%\\.setup-complete');
    expect(startBat).toContain("GetEnvironmentVariable('Path','Machine')");
    expect(startBat).not.toMatch(/[\x0b\v]/);
    expect(startBat).toContain('call codex');

    // Safe repos auto-install without (Y/n) approval prompts
    expect(installPs1).toContain("$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'");
    expect(installPs1).toContain('--disable-interactivity');
    expect(installPs1).toContain('< nul');
    expect(installPs1).not.toContain('Approve these installations');
    expect(installPs1).not.toContain('Run project dependency commands');
    expect(installPs1).toContain("foreach ($tpl in @('.env.example', '.env.template', '.env.sample'))");
    expect(installPs1).toContain('[INFO] Created .env from $tpl');

    expect(userGuideHtml).toContain('1-Step Launch');
    expect(userGuideHtml).toContain('START-lit-review-starter.bat');
    expect(userGuideHtml).toContain("What's inside this folder?");
    expect(userGuideHtml).toContain("You don't need to open this folder if you just want to run the app.");
    expect(userGuideHtml).toContain('Security &amp; Official Sources');
    expect(userGuideHtml).toContain('Security Check: Safe');
    expect(userGuideHtml).toContain('Verified official sources · No malicious scripts detected');
    expect(userGuideHtml).toContain('lit-review-starter/_repoready/SECURITY-AUDIT.md');
    expect(userGuideHtml).not.toContain('Required Software');
    expect(userGuideHtml).not.toContain('Troubleshooting &amp; Reset');
    expect(userGuideHtml).not.toContain('(92/100)');
    expect(userGuideHtml).not.toContain('Audit Findings');
  });

  it('uses authenticated api.github.com zipball with Bearer headers when a GitHub token is provided', async () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'agilebotanist',
        repo: 'private-starter',
        fullName: 'agilebotanist/private-starter',
        description: 'Private repo test',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/agilebotanist/private-starter',
        stars: 1,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'README.md', type: 'blob' }],
      truncatedTree: false,
      files: { 'README.md': '# Private Starter' },
      releasesCount: 0,
    });
    const device = {
      os: 'windows' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: false,
    };
    const compat = evaluateCompatibility(analysis, device);
    const selected = analysis.requirements.filter((r) => r.selected);

    const mockZip = new JSZip();
    mockZip.file('agilebotanist-private-starter-abcdef/README.md', '# Private');
    const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    await buildCompleteSetupPackage(
      analysis,
      device,
      compat,
      selected,
      async (url, init) => {
        calls.push({ url, init });
        return mockBuf;
      },
      '  ghp_private_token  '
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://api.github.com/repos/agilebotanist/private-starter/zipball/abcdef1234567890abcdef1234567890abcdef12'
    );
    expect(calls[0].init?.headers).toEqual({
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ghp_private_token',
    });

    const unauthCalls: Array<{ url: string; init?: RequestInit }> = [];
    await buildCompleteSetupPackage(analysis, device, compat, selected, async (url, init) => {
      unauthCalls.push({ url, init });
      return mockBuf;
    });
    expect(unauthCalls[0].url).toBe(
      'https://codeload.github.com/agilebotanist/private-starter/zip/abcdef1234567890abcdef1234567890abcdef12'
    );
    expect(unauthCalls[0].init).toBeUndefined();
  });

  it('routes 3-item root bundles for macOS (Start <repo>.app) and Linux (START-<repo>.desktop) with LF endings and 755 permissions', async () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'agilebotanist',
        repo: 'lit-review-starter',
        fullName: 'agilebotanist/lit-review-starter',
        description: 'AI literature review workflow',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/agilebotanist/lit-review-starter',
        stars: 50,
        topics: [],
        sizeKb: 50,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [
        { path: 'README.md', type: 'blob' },
        { path: 'uv.lock', type: 'blob' },
        { path: 'docker-compose.yml', type: 'blob' },
      ],
      truncatedTree: false,
      files: {
        'README.md': 'Requires Node.js 18+, uv, and Codex CLI.',
        'docker-compose.yml': 'services:\n  app:\n    image: node:20',
      },
      releasesCount: 0,
    });

    const mockZip = new JSZip();
    mockZip.file('lit-review-starter-abcdef/README.md', '# Hello');
    const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });

    // 1. macOS routing
    const macDevice = {
      os: 'macos' as const,
      arch: 'arm64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: true,
    };
    const macCompat = evaluateCompatibility(analysis, macDevice);
    const macSelected = analysis.requirements.filter((r) => r.selected);
    const macPkg = await buildCompleteSetupPackage(
      analysis,
      macDevice,
      macCompat,
      macSelected,
      async () => mockBuf,
      undefined,
      sampleSafeAudit
    );
    expect(macPkg.filename).toBe('RepoReady-lit-review-starter-macos.zip');
    const macZip = await JSZip.loadAsync(await macPkg.blob.arrayBuffer());
    expect(getTopLevelItems(macZip, 'RepoReady-lit-review-starter/')).toEqual([
      'Start lit-review-starter.app',
      'USER-GUIDE.html',
      'lit-review-starter',
    ]);

    const plist = await macZip.file('RepoReady-lit-review-starter/Start lit-review-starter.app/Contents/Info.plist')!.async('string');
    const icnsBytes = await macZip.file('RepoReady-lit-review-starter/Start lit-review-starter.app/Contents/Resources/AppIcon.icns')!.async('uint8array');
    const macRunnerFile = macZip.file('RepoReady-lit-review-starter/Start lit-review-starter.app/Contents/MacOS/run')!;
    const macRunner = await macRunnerFile.async('string');
    const macRunShFile = macZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/run.sh')!;
    const macRunSh = await macRunShFile.async('string');
    const macInstallSh = await macZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/install.sh')!.async('string');
    const macVerifySh = await macZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/verify.sh')!.async('string');
    const macGuide = await macZip.file('RepoReady-lit-review-starter/USER-GUIDE.html')!.async('string');

    expect(plist).toContain('<string>AppIcon</string>');
    expect(plist).toContain('<string>Start lit-review-starter</string>');
    expect(String.fromCharCode(...icnsBytes.slice(0, 4))).toBe('icns');
    expect(Number(macRunnerFile.unixPermissions) & 0o777).toBe(0o755);
    expect(macRunner).toContain('xattr -dr com.apple.quarantine');
    expect(macRunner).toContain('lit-review-starter/_repoready/run.sh');
    expect(macRunner).not.toContain('\r\n');

    expect(Number(macRunShFile.unixPermissions) & 0o777).toBe(0o755);
    expect(macRunSh).toContain('export COREPACK_ENABLE_DOWNLOAD_PROMPT=0');
    expect(macRunSh).toContain('LOG_FILE="$RR_DIR/install.log"');
    expect(macRunSh).toContain('< /dev/null');
    expect(macRunSh).toContain('INSTALL_CODE=$?');
    expect(macRunSh).toContain('printf "\\r    [%-20s] %3d%%  Installing dependencies...');
    expect(macRunSh).toContain('[####################] 100%%  Dependencies installed!');
    expect(macRunSh).toContain('[1/3] Preparing environment for lit-review-starter...');
    expect(macRunSh).toContain('[2/3] Installing project dependencies (this happens only once)...');
    expect(macRunSh).toContain('[3/3] Starting lit-review-starter and opening your browser...');
    expect(macRunSh).toContain('_repoready/.setup-complete');
    expect(macRunSh).toContain('source "$HOME/.zshrc"');
    expect(macRunSh).toContain('export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"');
    expect(macRunSh).toContain('set +e');
    expect(macRunSh).toContain('codex');
    expect(macRunSh).not.toContain('\r\n');

    // Safe repos auto-install without (Y/n) approval prompts
    expect(macInstallSh).toContain('export COREPACK_ENABLE_DOWNLOAD_PROMPT=0');
    expect(macInstallSh).toContain('< /dev/null');
    expect(macInstallSh).not.toContain('Approve installing missing software');
    expect(macInstallSh).not.toContain('Run project dependency commands');
    expect(macInstallSh).toContain('brew install uv');
    expect(macInstallSh).toContain('brew install --cask docker');
    expect(macInstallSh).toContain('for tpl in ".env.example" ".env.template" ".env.sample"');
    expect(macInstallSh).not.toContain('\r\n');
    expect(macVerifySh).toContain('Verification Summary:');
    expect(macVerifySh).not.toContain('\r\n');
    expect(macZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/SECURITY-AUDIT.md')).not.toBeNull();
    expect(macGuide).toContain('Start lit-review-starter.app');

    // 2. Linux routing
    const linuxDevice = {
      os: 'linux' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: true,
    };
    const linuxCompat = evaluateCompatibility(analysis, linuxDevice);
    const linuxPkg = await buildCompleteSetupPackage(
      analysis,
      linuxDevice,
      linuxCompat,
      macSelected,
      async () => mockBuf,
      undefined,
      sampleSafeAudit
    );
    expect(linuxPkg.filename).toBe('RepoReady-lit-review-starter-linux.zip');
    const linuxZip = await JSZip.loadAsync(await linuxPkg.blob.arrayBuffer());
    expect(getTopLevelItems(linuxZip, 'RepoReady-lit-review-starter/')).toEqual([
      'START-lit-review-starter.desktop',
      'USER-GUIDE.html',
      'lit-review-starter',
    ]);

    const desktopFile = linuxZip.file('RepoReady-lit-review-starter/START-lit-review-starter.desktop')!;
    const desktopEntry = await desktopFile.async('string');
    const linuxInstall = await linuxZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/install.sh')!.async('string');
    const linuxRunSh = await linuxZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/run.sh')!.async('string');
    expect(Number(desktopFile.unixPermissions) & 0o777).toBe(0o755);
    expect(desktopEntry).toContain('Icon=media-playback-start');
    expect(desktopEntry).toContain('Terminal=true');
    expect(desktopEntry).toContain('./lit-review-starter/_repoready/run.sh');
    expect(desktopEntry).not.toContain('\r\n');
    expect(linuxRunSh).toContain('printf "\\r    [%-20s] %3d%%  Installing dependencies...');
    expect(linuxRunSh).toContain('[####################] 100%%  Dependencies installed!');
    expect(linuxInstall).toContain('command -v apt-get');
    expect(linuxInstall).toContain('command -v dnf');
    expect(linuxInstall).toContain('command -v pacman');
    expect(linuxInstall).toContain('sudo apt-get install -y');
    expect(linuxInstall).not.toContain('\r\n');
    expect(linuxZip.file('RepoReady-lit-review-starter/lit-review-starter/_repoready/SECURITY-AUDIT.md')).not.toBeNull();
  });

  it('requires explicit confirmation only when securityAudit riskLevel is high', async () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'risky-app',
        fullName: 'example/risky-app',
        description: 'Risky app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/risky-app',
        stars: 1,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({ dependencies: { react: '^18.0.0' }, scripts: { dev: 'vite' } }),
      },
      releasesCount: 0,
    });
    const highRiskAudit: SecurityAuditReport = {
      ...sampleSafeAudit,
      trustScore: 30,
      riskLevel: 'high',
    };
    const device = {
      os: 'windows' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: false,
    };
    const compat = evaluateCompatibility(analysis, device);
    const selected = analysis.requirements.filter((r) => r.selected);

    const mockZip = new JSZip();
    mockZip.file('risky-app-abcdef/package.json', '{}');
    const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });

    const pkg = await buildCompleteSetupPackage(
      analysis,
      device,
      compat,
      selected,
      async () => mockBuf,
      undefined,
      highRiskAudit
    );
    const zip = await JSZip.loadAsync(await pkg.blob.arrayBuffer());
    const installPs1 = await zip.file('RepoReady-risky-app/risky-app/_repoready/install.ps1')!.async('string');
    expect(installPs1).toContain('High-risk security warnings were flagged');
    expect(installPs1).toContain('Read-Host');
  });

  it('prefixes primaryLaunch with call and guards missing node_modules in Windows START-<repo>.bat', () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'web-app',
        fullName: 'example/web-app',
        description: 'React app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/web-app',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({ dependencies: { react: '^18.0.0' }, scripts: { dev: 'vite' } }),
      },
      releasesCount: 0,
    });
    const selected = analysis.requirements.filter((r) => r.selected);
    const launchBat = generateLaunchScript(analysis, selected);
    expect(launchBat).toContain('if exist "package.json" if not exist "node_modules"');
    expect(launchBat).toContain('set HOST=127.0.0.1');
    expect(launchBat).toContain('call npm run dev');
  });

  it('injects --host 127.0.0.1 for Vite dev servers and exports HOST=127.0.0.1 on Windows and Unix', async () => {
    const viteNpmAnalysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'vite-app',
        fullName: 'example/vite-app',
        description: 'Vite React app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/vite-app',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          dependencies: { react: '^18.0.0' },
          devDependencies: { vite: '^5.4.0' },
          scripts: { dev: 'vite' },
        }),
      },
      releasesCount: 0,
    });
    const selected = viteNpmAnalysis.requirements.filter((r) => r.selected);
    const winLaunch = generateLaunchScript(viteNpmAnalysis, selected);
    expect(winLaunch).toContain('set HOST=127.0.0.1');
    expect(winLaunch).toContain('set STREAMLIT_SERVER_ADDRESS=127.0.0.1');
    expect(winLaunch).toContain('.venv\\Scripts\\activate.bat');
    expect(winLaunch).toContain('if not exist "environment.yml" goto :skip_conda');
    expect(winLaunch).toContain('call conda activate %CONDA_ENV%');
    expect(winLaunch).toContain('still contains placeholder API keys.');
    expect(winLaunch).toContain('call npm run dev -- --host 127.0.0.1');

    expect(formatLaunchCommand('npm start', viteNpmAnalysis)).toBe('npm start -- --host 127.0.0.1');
    expect(formatLaunchCommand('yarn start', viteNpmAnalysis)).toBe('yarn start --host 127.0.0.1');
    expect(formatLaunchCommand('pnpm start', viteNpmAnalysis)).toBe('pnpm start --host 127.0.0.1');
    expect(formatLaunchCommand('npx vite', viteNpmAnalysis)).toBe('npx vite --host 127.0.0.1');

    const nextAnalysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'next-app',
        fullName: 'example/next-app',
        description: 'Next.js app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/next-app',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          dependencies: { next: '^15.0.0', react: '^19.0.0' },
          scripts: { dev: 'next dev' },
        }),
      },
      releasesCount: 0,
    });
    expect(formatLaunchCommand('npm run dev', nextAnalysis)).toBe('npm run dev -- -H 127.0.0.1');
    expect(formatLaunchCommand('yarn dev', nextAnalysis)).toBe('yarn dev -H 127.0.0.1');
    expect(formatLaunchCommand('next dev', nextAnalysis)).toBe('next dev -H 127.0.0.1');
  });

  it('guards missing node_modules and disables set -e before launch in Unix _repoready/run.sh', async () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'web-app',
        fullName: 'example/web-app',
        description: 'React app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/web-app',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({ dependencies: { react: '^18.0.0' }, scripts: { dev: 'vite' } }),
      },
      releasesCount: 0,
    });
    const linuxDevice = {
      os: 'linux' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: true,
    };
    const compat = evaluateCompatibility(analysis, linuxDevice);
    const selected = analysis.requirements.filter((r) => r.selected);

    const mockZip = new JSZip();
    mockZip.file('web-app-abcdef/package.json', '{}');
    mockZip.file('web-app-abcdef/scripts/run.sh', '#!/usr/bin/env bash\r\necho hi\r\n');
    const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });

    const pkg = await buildCompleteSetupPackage(analysis, linuxDevice, compat, selected, async () => mockBuf);
    const zip = await JSZip.loadAsync(await pkg.blob.arrayBuffer());
    const runSh = await zip.file('RepoReady-web-app/web-app/_repoready/run.sh')!.async('string');
    const repoRunShFile = zip.file('RepoReady-web-app/web-app/scripts/run.sh')!;
    const repoRunSh = await repoRunShFile.async('string');

    expect(Number(repoRunShFile.unixPermissions) & 0o777).toBe(0o755);
    expect(repoRunSh).not.toContain('\r\n');

    expect(runSh).toContain('if [[ -f "package.json" && ! -d "node_modules" ]]');
    expect(runSh).toContain('if [[ -f ".venv/bin/activate" ]]; then source ".venv/bin/activate"; elif [[ -f "venv/bin/activate" ]]; then source "venv/bin/activate"; fi');
    expect(runSh).toContain('if [[ -f "environment.yml" ]] && command -v conda');
    expect(runSh).toContain('conda activate "$CONDA_ENV"');
    expect(runSh).toContain('still contains placeholder API keys.');
    expect(runSh).toContain('export HOST=127.0.0.1');
    expect(runSh).toContain('export STREAMLIT_SERVER_ADDRESS=127.0.0.1');
    expect(runSh).toContain('set +e');
    expect(runSh).toContain('trap pause_on_exit EXIT');
    expect(runSh).toContain('LAUNCH_CODE=$?');
    expect(runSh).toContain('npm run dev');
    expect(runSh).toContain('Press Enter to close...');
    expect(runSh).not.toContain('\r\n');
  });

  it('checks that the Docker daemon is running before executing Docker launch commands', async () => {
    const dockerAnalysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'docker-stack',
        fullName: 'example/docker-stack',
        description: 'Docker Compose stack',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/docker-stack',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'docker-compose.yml', type: 'blob' }],
      truncatedTree: false,
      files: {
        'docker-compose.yml': 'services:\n  web:\n    image: nginx:alpine',
      },
      releasesCount: 0,
    });
    const selected = dockerAnalysis.requirements.filter((r) => r.selected);

    const winStart = generateLaunchScript(dockerAnalysis, selected);
    expect(winStart).toContain('docker info >nul 2>&1');
    expect(winStart).toContain('Please start Docker Desktop');

    const linuxDevice = {
      os: 'linux' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: true,
    };
    const compat = evaluateCompatibility(dockerAnalysis, linuxDevice);
    const mockZip = new JSZip();
    mockZip.file('docker-stack-abcdef/docker-compose.yml', 'services: {}');
    const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });
    const pkg = await buildCompleteSetupPackage(dockerAnalysis, linuxDevice, compat, selected, async () => mockBuf);
    const zip = await JSZip.loadAsync(await pkg.blob.arrayBuffer());
    const runSh = await zip.file('RepoReady-docker-stack/docker-stack/_repoready/run.sh')!.async('string');

    expect(runSh).toContain('if ! docker info >/dev/null 2>&1; then');
    expect(runSh).toContain('Press Enter once Docker is running...');
  });

  it('keeps USER-GUIDE.html strictly 2 sections for standard runnable repos and renders Next Steps for special archetypes', () => {
    const winDevice = {
      os: 'windows' as const,
      arch: 'x64' as const,
      browser: 'chrome' as const,
      archConfidence: 'high' as const,
      isOverridden: false,
    };

    // 1. Standard runnable Vite + React app -> clean 2-section USER-GUIDE.html
    const runnableAnalysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'todo-react',
        fullName: 'example/todo-react',
        description: 'Todo web app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/todo-react',
        stars: 20,
        topics: [],
        sizeKb: 20,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }, { path: 'package-lock.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          name: 'todo-react',
          dependencies: { react: '^18.0.0' },
          devDependencies: { vite: '^5.4.0' },
          scripts: { dev: 'vite' },
        }),
      },
      releasesCount: 0,
    });
    expect(runnableAnalysis.nextSteps).toEqual([]);
    const cleanGuide = generateUserGuideHtml(
      runnableAnalysis,
      winDevice,
      evaluateCompatibility(runnableAnalysis, winDevice),
      runnableAnalysis.requirements.filter((r) => r.selected),
      sampleSafeAudit
    );
    expect(cleanGuide).toContain('1-Step Launch');
    expect(cleanGuide).toContain('Security &amp; Official Sources');
    expect(cleanGuide).not.toContain('Next Steps for This Project');
    expect(cleanGuide).toContain(
      'Generated by <a href="https://github.com/AbdelrahmanAbdel-Aal/RepoReady" target="_blank" rel="noopener noreferrer"'
    );
    expect(cleanGuide).toContain('>RepoReady</a>');
    expect(cleanGuide).toContain('Enjoyed this setup? Support the open-source project with a');
    expect(cleanGuide).toContain('>⭐ on GitHub</a>');

    // 2. Library / SDK + requires-api-keys
    const libWithEnv = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'my-sdk',
        fullName: 'example/my-sdk',
        description: 'Client SDK',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/my-sdk',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }, { path: '.env.example', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({ name: '@acme/my-sdk', main: 'dist/index.js' }),
        '.env.example': 'ACME_API_KEY=\nACME_SECRET=\n',
      },
      releasesCount: 0,
    });
    const libGuide = generateUserGuideHtml(
      libWithEnv,
      winDevice,
      evaluateCompatibility(libWithEnv, winDevice),
      libWithEnv.requirements.filter((r) => r.selected),
      sampleSafeAudit
    );
    expect(libGuide).toContain('Next Steps for This Project');
    expect(libGuide).toContain('@acme/my-sdk');
    expect(libGuide).toContain('ACME_API_KEY');
    expect(libGuide).toContain('my-sdk/.env');

    // 3. Mobile / Game (Flutter)
    const flutterApp = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'flutter-app',
        fullName: 'example/flutter-app',
        description: 'Mobile app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/flutter-app',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'pubspec.yaml', type: 'blob' }, { path: 'android/app/AndroidManifest.xml', type: 'blob' }],
      truncatedTree: false,
      files: { 'pubspec.yaml': 'name: flutter_app' },
      releasesCount: 0,
    });
    const flutterGuide = generateUserGuideHtml(
      flutterApp,
      winDevice,
      evaluateCompatibility(flutterApp, winDevice),
      flutterApp.requirements.filter((r) => r.selected)
    );
    expect(flutterGuide).toContain('Next Steps for This Project');
    expect(flutterGuide).toContain('Android Studio');

    // 4. Docs-only repository
    const docsRepo = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'study-notes',
        fullName: 'example/study-notes',
        description: 'Course notes',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/study-notes',
        stars: 5,
        topics: [],
        sizeKb: 5,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'README.md', type: 'blob' }, { path: 'chapter1.md', type: 'blob' }],
      truncatedTree: false,
      files: { 'README.md': '# Study Notes' },
      releasesCount: 0,
    });
    const docsGuide = generateUserGuideHtml(
      docsRepo,
      winDevice,
      evaluateCompatibility(docsRepo, winDevice),
      docsRepo.requirements.filter((r) => r.selected)
    );
    expect(docsGuide).toContain('Next Steps for This Project');
    expect(docsGuide).toContain('study-notes/');

    // 5. Embedded hardware + GPU/ML + Monorepo + OS-locked detection
    const specializedRepo = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'edge-ml',
        fullName: 'example/edge-ml',
        description: 'Embedded + ML monorepo',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/edge-ml',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [
        { path: 'platformio.ini', type: 'blob' },
        { path: 'requirements.txt', type: 'blob' },
        { path: 'pnpm-workspace.yaml', type: 'blob' },
        { path: 'apps/web/package.json', type: 'blob' },
        { path: 'packages/core/package.json', type: 'blob' },
      ],
      truncatedTree: false,
      files: {
        'requirements.txt': 'torch==2.5.0\ntransformers==4.45.0',
        'README.md': 'This utility is macOS only and requires Xcode.',
      },
      releasesCount: 0,
    });
    const ids = (specializedRepo.nextSteps ?? []).map((s) => s.archetype);
    expect(ids).toContain('embedded-hardware');
    expect(ids).toContain('gpu-ml-heavy');
    expect(ids).toContain('monorepo');
    expect(ids).toContain('os-locked');
  });

  it('evaluates pre-download launch readiness for 1-click vs guided setup repositories', () => {
    const baseMeta = {
      owner: 'example',
      repo: 'demo-app',
      fullName: 'example/demo-app',
      description: 'Demo application',
      defaultBranch: 'main',
      commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
      htmlUrl: 'https://github.com/example/demo-app',
      stars: 20,
      topics: [],
      sizeKb: 20,
      updatedAt: '2026-12-01T00:00:00Z',
    };

    // Standard Node.js / Vite app -> 1-Click Launch Ready
    const nodeApp = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [{ path: 'package.json', type: 'blob' }, { path: 'package-lock.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          name: 'demo-app',
          dependencies: { react: '^18.0.0' },
          devDependencies: { vite: '^5.4.0' },
          scripts: { dev: 'vite' },
        }),
      },
      releasesCount: 0,
    });
    const nodeReadiness = evaluateLaunchReadiness(nodeApp, 'windows');
    expect(nodeReadiness.status).toBe('ready');
    expect(nodeReadiness.label).toBe('This repo can be launched in 1 click');
    expect(nodeReadiness.detail).toBe('Auto-installs & runs locally via START script');
    expect(nodeReadiness.reasons).toEqual([]);

    // Standard Python app (requirements.txt + app.py) -> 1-Click Launch Ready
    const pyApp = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [{ path: 'requirements.txt', type: 'blob' }, { path: 'app.py', type: 'blob' }],
      truncatedTree: false,
      files: {
        'requirements.txt': 'flask==3.0.0',
        'app.py': 'from flask import Flask\napp = Flask(__name__)',
      },
      releasesCount: 0,
    });
    const pyReadiness = evaluateLaunchReadiness(pyApp, 'macos');
    expect(pyReadiness.status).toBe('ready');
    expect(pyReadiness.label).toBe('This repo can be launched in 1 click');

    // Repo with .env.example & docker-compose.yml -> Guided Setup Required
    const guidedEnvDocker = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [
        { path: 'package.json', type: 'blob' },
        { path: '.env.example', type: 'blob' },
        { path: 'docker-compose.yml', type: 'blob' },
      ],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({ name: 'demo-app', scripts: { dev: 'next dev' } }),
        '.env.example': 'OPENAI_API_KEY=\nDATABASE_URL=\n',
        'docker-compose.yml': 'services:\n  db:\n    image: postgres:16',
      },
      releasesCount: 0,
    });
    const envDockerReadiness = evaluateLaunchReadiness(guidedEnvDocker, 'windows');
    expect(envDockerReadiness.status).toBe('guided');
    expect(envDockerReadiness.label).toBe('This repo needs extra steps (included in USER-GUIDE.html)');
    expect(envDockerReadiness.detail).toContain('Requires .env / API keys');
    expect(envDockerReadiness.detail).toContain('Docker / multi-service setup');

    // Docs / library repo -> Guided Setup Required
    const docsOnly = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [{ path: 'README.md', type: 'blob' }],
      truncatedTree: false,
      files: { 'README.md': '# Awesome Notes' },
      releasesCount: 0,
    });
    const docsReadiness = evaluateLaunchReadiness(docsOnly, 'linux');
    expect(docsReadiness.status).toBe('guided');
    expect(docsReadiness.label).toBe('This repo needs extra steps (included in USER-GUIDE.html)');
    expect(docsReadiness.detail).toContain('Library / non-runnable repo');

    // /releases/tag/latest URL -> Guided Setup with GitHub Releases hint
    const releaseUrlRepo = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          name: 'demo-app',
          scripts: { dev: 'vite' },
        }),
      },
      releasesCount: 2,
      isReleaseUrl: true,
    });
    const releaseReadiness = evaluateLaunchReadiness(releaseUrlRepo, 'windows');
    expect(releaseReadiness.status).toBe('guided');
    expect(releaseReadiness.label).toBe('This repo needs extra steps (included in USER-GUIDE.html)');
    expect(releaseReadiness.detail).toBe('Release link pasted — check GitHub Releases for pre-built binaries');

    // Build-only Node.js repo (no start/dev script) -> Guided Setup
    const buildOnlyNode = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          name: 'build-only-pkg',
          scripts: { build: 'vite build' },
        }),
      },
      releasesCount: 0,
    });
    const buildOnlyReadiness = evaluateLaunchReadiness(buildOnlyNode, 'windows');
    expect(buildOnlyReadiness.status).toBe('guided');
    expect(buildOnlyReadiness.label).toBe('This repo needs extra steps (included in USER-GUIDE.html)');
    expect(buildOnlyReadiness.detail).toBe('No direct start command detected — see USER-GUIDE.html');

    // Python repo without recognized entry file or launch command -> Guided Setup
    const pyHelperOnly = analyzeRepositorySnapshot({
      metadata: baseMeta,
      tree: [{ path: 'requirements.txt', type: 'blob' }, { path: 'helpers.py', type: 'blob' }],
      truncatedTree: false,
      files: {
        'requirements.txt': 'requests==2.32.0',
        'helpers.py': 'def clean(x): return x.strip()',
      },
      releasesCount: 0,
    });
    const pyHelperReadiness = evaluateLaunchReadiness(pyHelperOnly, 'linux');
    expect(pyHelperReadiness.status).toBe('guided');
    expect(pyHelperReadiness.detail).toBe('No direct start command detected — see USER-GUIDE.html');

    // Windows launcher pauses cleanly even if launch command exits non-zero
    const winLaunch = generateLaunchScript(nodeApp, nodeApp.requirements.filter((r) => r.selected));
    expect(winLaunch).toContain("Launch command exited with an error code");
    expect(winLaunch).toContain('\npause\n');
  });
});
