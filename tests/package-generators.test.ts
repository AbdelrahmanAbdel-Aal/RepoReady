import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { analyzeRepositorySnapshot } from '../src/core/repository-analyzer';
import { evaluateCompatibility } from '../src/core/compatibility-engine';
import { buildCompleteSetupPackage } from '../src/core/setup-package-generator';
import { generateLaunchScript } from '../src/core/script-generators/launch-generator';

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
    const setupBat = await outZip.file('RepoReady-lit-review-starter/1-SETUP.bat')!.async('string');
    const verifyBat = await outZip.file('RepoReady-lit-review-starter/2-VERIFY.bat')!.async('string');

    expect(setupBat).toContain('%~dp0setup\\install.ps1');
    expect(verifyBat).toContain('%~dp0setup\\verify.ps1');
    expect(verifyBat).not.toMatch(/[\x0b\v]/);

    const launchBat = generateLaunchScript(analysis, selected);
    expect(launchBat).toContain('codex');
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
    const macSetupFile = macZip.file('RepoReady-lit-review-starter/1-SETUP.command');
    const macVerifyFile = macZip.file('RepoReady-lit-review-starter/2-VERIFY.command');
    const macStartFile = macZip.file('RepoReady-lit-review-starter/3-START.command');

    expect(macSetupFile).not.toBeNull();
    expect(macVerifyFile).not.toBeNull();
    expect(macStartFile).not.toBeNull();
    expect(macZip.file('RepoReady-lit-review-starter/1-SETUP.bat')).toBeNull();
    expect(Number(macSetupFile!.unixPermissions) & 0o777).toBe(0o755);

    const macSetup = await macSetupFile!.async('string');
    const macVerify = await macVerifyFile!.async('string');
    const macStart = await macStartFile!.async('string');
    expect(macSetup).toContain('#!/usr/bin/env bash');
    expect(macSetup).toContain('set -euo pipefail');
    expect(macSetup).toContain('brew install uv');
    expect(macSetup).toContain('brew install --cask docker');
    expect(macSetup).not.toContain('\r\n');
    expect(macVerify).toContain('Verification Summary:');
    expect(macVerify).not.toContain('\r\n');
    expect(macStart).toContain('exec codex');
    expect(macStart).not.toContain('\r\n');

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
    const linuxSetupFile = linuxZip.file('RepoReady-lit-review-starter/1-SETUP.sh');
    const linuxVerifyFile = linuxZip.file('RepoReady-lit-review-starter/2-VERIFY.sh');
    const linuxStartFile = linuxZip.file('RepoReady-lit-review-starter/3-START.sh');

    expect(linuxSetupFile).not.toBeNull();
    expect(linuxVerifyFile).not.toBeNull();
    expect(linuxStartFile).not.toBeNull();
    expect(linuxZip.file('RepoReady-lit-review-starter/1-SETUP.bat')).toBeNull();
    expect(Number(linuxSetupFile!.unixPermissions) & 0o777).toBe(0o755);

    const linuxSetup = await linuxSetupFile!.async('string');
    expect(linuxSetup).toContain('#!/usr/bin/env bash');
    expect(linuxSetup).toContain('command -v apt-get');
    expect(linuxSetup).toContain('command -v dnf');
    expect(linuxSetup).toContain('command -v pacman');
    expect(linuxSetup).toContain('sudo apt-get install -y');
    expect(linuxSetup).not.toContain('\r\n');
  });
});
