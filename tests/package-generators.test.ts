import { describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import JSZip from 'jszip';
import { analyzeRepositorySnapshot } from '../src/core/repository-analyzer';
import { evaluateCompatibility } from '../src/core/compatibility-engine';
import { buildCompleteSetupPackage } from '../src/core/setup-package-generator';
import { generateLaunchScript, formatLaunchCommand } from '../src/core/script-generators/launch-generator';

describe('package-generators', () => {
  it('generates a complete Windows ZIP package with pinned files and sanitized paths', async () => {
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

    const pkg = await buildCompleteSetupPackage(analysis, device, compat, selected, async () => mockBuf);
    expect(pkg.filename).toBe('RepoReady-lit-review-starter-windows.zip');
    expect(pkg.includedRepoFiles).toBe(1);
    expect(pkg.skippedUnsafeFiles).toBe(1);

    const outZip = await JSZip.loadAsync(await pkg.blob.arrayBuffer());
    const runBatFile = outZip.file('RepoReady-lit-review-starter/RUN.bat');
    expect(runBatFile).not.toBeNull();
    expect(outZip.file('RepoReady-lit-review-starter/1-SETUP.bat')).toBeNull();
    expect(outZip.file('RepoReady-lit-review-starter/2-VERIFY.bat')).toBeNull();
    expect(outZip.file('RepoReady-lit-review-starter/3-START.bat')).toBeNull();
    expect(outZip.file('RepoReady-lit-review-starter/REQUIREMENTS.json')).toBeNull();
    expect(outZip.file('RepoReady-lit-review-starter/setup/REQUIREMENTS.json')).not.toBeNull();

    const runBat = await runBatFile!.async('string');
    const userGuideHtml = await outZip.file('RepoReady-lit-review-starter/USER-GUIDE.html')!.async('string');
    const installPs1 = await outZip.file('RepoReady-lit-review-starter/setup/install.ps1')!.async('string');
    const configurePs1 = await outZip.file('RepoReady-lit-review-starter/setup/configure.ps1')!.async('string');
    const verifyPs1 = await outZip.file('RepoReady-lit-review-starter/setup/verify.ps1')!.async('string');

    expect(installPs1.startsWith('\uFEFF')).toBe(true);
    expect(configurePs1.startsWith('\uFEFF')).toBe(true);
    expect(verifyPs1.startsWith('\uFEFF')).toBe(true);
    expect(installPs1).toContain('\r\n');
    expect(verifyPs1).toContain('\r\n');

    if (process.platform === 'win32') {
      const tmpDir = mkdtempSync(join(tmpdir(), 'repoready-ps-'));
      try {
        for (const [name, content] of [
          ['install.ps1', installPs1],
          ['configure.ps1', configurePs1],
          ['verify.ps1', verifyPs1],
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

    expect(runBat).toContain('%~dp0setup\\install.ps1');
    expect(runBat).toContain('%~dp0setup\\verify.ps1');
    expect(runBat).toContain('setup\\.setup-complete');
    expect(runBat).toContain("GetEnvironmentVariable('Path','Machine')");
    expect(runBat).not.toMatch(/[\x0b\v]/);
    expect(userGuideHtml).toContain('RUN.bat');
    expect(installPs1).toContain(
      '$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")'
    );
    expect(installPs1).toContain('Run project dependency commands inside .\\project? (Y/n)');
    expect(installPs1).toContain("if ($projAnswer -notmatch '^[Nn]')");
    expect(installPs1).toContain("foreach ($tpl in @('.env.example', '.env.template', '.env.sample'))");
    expect(installPs1).toContain('[INFO] Created .env from $tpl');

    const launchBat = generateLaunchScript(analysis, selected);
    expect(launchBat).toContain('call codex');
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

  it('routes OS-specific setup packages for macOS (.command) and Linux (.sh) with LF endings and 755 permissions', async () => {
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
      async () => mockBuf
    );
    expect(macPkg.filename).toBe('RepoReady-lit-review-starter-macos.zip');
    const macZip = await JSZip.loadAsync(await macPkg.blob.arrayBuffer());
    const macRunFile = macZip.file('RepoReady-lit-review-starter/RUN.command');
    const macInstallFile = macZip.file('RepoReady-lit-review-starter/setup/install.sh');
    const macVerifyFile = macZip.file('RepoReady-lit-review-starter/setup/verify.sh');

    expect(macRunFile).not.toBeNull();
    expect(macInstallFile).not.toBeNull();
    expect(macVerifyFile).not.toBeNull();
    expect(macZip.file('RepoReady-lit-review-starter/1-SETUP.command')).toBeNull();
    expect(macZip.file('RepoReady-lit-review-starter/1-SETUP.bat')).toBeNull();
    expect(macZip.file('RepoReady-lit-review-starter/RUN.bat')).toBeNull();
    expect(macZip.file('RepoReady-lit-review-starter/REQUIREMENTS.json')).toBeNull();
    expect(macZip.file('RepoReady-lit-review-starter/setup/REQUIREMENTS.json')).not.toBeNull();
    expect(Number(macRunFile!.unixPermissions) & 0o777).toBe(0o755);

    const macRun = await macRunFile!.async('string');
    const macInstall = await macInstallFile!.async('string');
    const macVerify = await macVerifyFile!.async('string');
    const macReadme = await macZip.file('RepoReady-lit-review-starter/README.md')!.async('string');
    const macGuide = await macZip.file('RepoReady-lit-review-starter/USER-GUIDE.html')!.async('string');

    expect(macRun).toContain('#!/usr/bin/env bash');
    expect(macRun).toContain('cd "$(dirname "$0")"');
    expect(macRun).toContain('xattr -dr com.apple.quarantine "$(dirname "$0")"');
    expect(macRun).toContain('setup/.setup-complete');
    expect(macRun).toContain('source "$HOME/.zshrc"');
    expect(macRun).toContain('export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"');
    expect(macRun).toContain('set +e');
    expect(macRun).toContain('codex');
    expect(macRun).toContain('Press Enter to close...');
    expect(macRun).not.toContain('\r\n');

    expect(macInstall).toContain('for tpl in ".env.example" ".env.template" ".env.sample"');
    expect(macInstall).toContain('[INFO] Created .env from $tpl');
    expect(macInstall).toContain('brew install uv');
    expect(macInstall).toContain('brew install --cask docker');
    expect(macInstall).toContain('Run project dependency commands inside ./project? (Y/n):');
    expect(macInstall).toContain('if [[ ! "${run_proj:-Y}" =~ ^[Nn] ]]');
    expect(macInstall).not.toContain('\r\n');
    expect(macVerify).toContain('Verification Summary:');
    expect(macVerify).not.toContain('\r\n');

    expect(macReadme).toContain('RUN.command');
    expect(macReadme).toContain('macOS Gatekeeper');
    expect(macGuide).toContain('RUN.command');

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
      async () => mockBuf
    );
    expect(linuxPkg.filename).toBe('RepoReady-lit-review-starter-linux.zip');
    const linuxZip = await JSZip.loadAsync(await linuxPkg.blob.arrayBuffer());
    const linuxRunFile = linuxZip.file('RepoReady-lit-review-starter/RUN.sh');
    const linuxInstallFile = linuxZip.file('RepoReady-lit-review-starter/setup/install.sh');
    const linuxVerifyFile = linuxZip.file('RepoReady-lit-review-starter/setup/verify.sh');

    expect(linuxRunFile).not.toBeNull();
    expect(linuxInstallFile).not.toBeNull();
    expect(linuxVerifyFile).not.toBeNull();
    expect(linuxZip.file('RepoReady-lit-review-starter/1-SETUP.sh')).toBeNull();
    expect(linuxZip.file('RepoReady-lit-review-starter/RUN.bat')).toBeNull();
    expect(linuxZip.file('RepoReady-lit-review-starter/setup/REQUIREMENTS.json')).not.toBeNull();
    expect(Number(linuxRunFile!.unixPermissions) & 0o777).toBe(0o755);

    const linuxRun = await linuxRunFile!.async('string');
    const linuxInstall = await linuxInstallFile!.async('string');
    expect(linuxRun).toContain('#!/usr/bin/env bash');
    expect(linuxRun).toContain('cd "$(dirname "$0")"');
    expect(linuxRun).toContain('setup/.setup-complete');
    expect(linuxRun).not.toContain('\r\n');
    expect(linuxInstall).toContain('#!/usr/bin/env bash');
    expect(linuxInstall).toContain('command -v apt-get');
    expect(linuxInstall).toContain('command -v dnf');
    expect(linuxInstall).toContain('command -v pacman');
    expect(linuxInstall).toContain('sudo apt-get install -y');
    expect(linuxInstall).not.toContain('\r\n');
  });

  it('prefixes primaryLaunch with call and guards missing node_modules in Windows 3-START.bat', () => {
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
    expect(winLaunch).toContain('[WARNING] project\\.env still contains placeholder API keys.');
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

    const viteYarnAnalysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'example',
        repo: 'vite-yarn-app',
        fullName: 'example/vite-yarn-app',
        description: 'Vite Yarn app',
        defaultBranch: 'main',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        htmlUrl: 'https://github.com/example/vite-yarn-app',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }, { path: 'yarn.lock', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({
          devDependencies: { vite: '^5.4.0' },
          scripts: { dev: 'vite' },
        }),
      },
      releasesCount: 0,
    });
    const yarnWinLaunch = generateLaunchScript(
      viteYarnAnalysis,
      viteYarnAnalysis.requirements.filter((r) => r.selected)
    );
    expect(yarnWinLaunch).toContain('call yarn dev --host 127.0.0.1');
  });

  it('guards missing node_modules and disables set -e before launch in Unix 3-START scripts', async () => {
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
    const startSh = await zip.file('RepoReady-web-app/RUN.sh')!.async('string');
    const repoRunShFile = zip.file('RepoReady-web-app/project/scripts/run.sh')!;
    const repoRunSh = await repoRunShFile.async('string');

    expect(Number(repoRunShFile.unixPermissions) & 0o777).toBe(0o755);
    expect(repoRunSh).not.toContain('\r\n');

    expect(startSh).toContain('if [[ -f "package.json" && ! -d "node_modules" ]]');
    expect(startSh).toContain('if [[ -f ".venv/bin/activate" ]]; then source ".venv/bin/activate"; elif [[ -f "venv/bin/activate" ]]; then source "venv/bin/activate"; fi');
    expect(startSh).toContain('if [[ -f "environment.yml" ]] && command -v conda');
    expect(startSh).toContain('conda activate "$CONDA_ENV"');
    expect(startSh).toContain('[WARNING] project/.env still contains placeholder API keys.');
    expect(startSh).toContain('export HOST=127.0.0.1');
    expect(startSh).toContain('export STREAMLIT_SERVER_ADDRESS=127.0.0.1');
    expect(startSh).toContain('set +e');
    expect(startSh).toContain('npm run dev');
    expect(startSh).toContain('Press Enter to close...');
    expect(startSh).not.toContain('\r\n');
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
    const startSh = await zip.file('RepoReady-docker-stack/RUN.sh')!.async('string');

    expect(startSh).toContain('if ! docker info >/dev/null 2>&1; then');
    expect(startSh).toContain('Press Enter once Docker is running...');
  });
});
