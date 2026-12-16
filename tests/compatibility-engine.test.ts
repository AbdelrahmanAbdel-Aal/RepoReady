import { describe, expect, it } from 'vitest';
import { evaluateCompatibility } from '../src/core/compatibility-engine';
import { analyzeRepositorySnapshot } from '../src/core/repository-analyzer';

describe('compatibility-engine', () => {
  it('flags macOS-only repositories as incompatible on Windows', () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'acme',
        repo: 'mac-tool',
        fullName: 'acme/mac-tool',
        description: 'Mac utility',
        defaultBranch: 'main',
        commitSha: '1111111111111111111111111111111111111111',
        htmlUrl: 'https://github.com/acme/mac-tool',
        stars: 10,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'README.md', type: 'blob' }],
      truncatedTree: false,
      files: { 'README.md': 'Only supported on macOS.' },
      releasesCount: 0,
    });

    const report = evaluateCompatibility(analysis, {
      os: 'windows',
      arch: 'x64',
      browser: 'chrome',
      archConfidence: 'high',
      isOverridden: false,
    });

    expect(report.level).toBe('incompatible');
    expect(report.blockers.length).toBeGreaterThan(0);
  });

  it('populates compatibility warnings when analysis confidence is partial', () => {
    const analysis = analyzeRepositorySnapshot({
      metadata: {
        owner: 'acme',
        repo: 'partial-tool',
        fullName: 'acme/partial-tool',
        description: 'Build-only JS tool',
        defaultBranch: 'main',
        commitSha: '2222222222222222222222222222222222222222',
        htmlUrl: 'https://github.com/acme/partial-tool',
        stars: 5,
        topics: [],
        sizeKb: 10,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      tree: [{ path: 'package.json', type: 'blob' }],
      truncatedTree: false,
      files: {
        'package.json': JSON.stringify({ name: 'partial-tool', scripts: { build: 'tsc' } }),
      },
      releasesCount: 0,
    });

    const report = evaluateCompatibility(analysis, {
      os: 'windows',
      arch: 'x64',
      browser: 'chrome',
      archConfidence: 'high',
      isOverridden: false,
    });

    expect(report.level).toBe('partial');
    expect(report.warnings.length).toBeGreaterThan(0);
  });
});
