import { describe, expect, it } from 'vitest';
import { analyzeRepositorySnapshot } from '../src/core/repository-analyzer';
import type { RepoSnapshot } from '../src/core/github-client';

function makeSnapshot(overrides: Partial<RepoSnapshot> & { files: Record<string, string>; treePaths: string[] }): RepoSnapshot {
  return {
    metadata: {
      owner: 'example',
      repo: 'sample-repo',
      fullName: 'example/sample-repo',
      description: overrides.metadata?.description ?? 'Sample repository',
      defaultBranch: 'main',
      commitSha: '1234567890abcdef1234567890abcdef12345678',
      htmlUrl: 'https://github.com/example/sample-repo',
      stars: 42,
      topics: [],
      sizeKb: 120,
      updatedAt: '2026-12-01T00:00:00Z',
      ...overrides.metadata,
    },
    tree: overrides.treePaths.map((p) => ({ path: p, type: 'blob' as const })),
    truncatedTree: overrides.truncatedTree ?? false,
    files: overrides.files,
    releasesCount: overrides.releasesCount ?? 0,
  };
}

describe('repository-analyzer', () => {
  it('accurately analyzes agilebotanist/lit-review-starter archetype without hardcoding', () => {
    const snap = makeSnapshot({
      metadata: {
        owner: 'agilebotanist',
        repo: 'lit-review-starter',
        fullName: 'agilebotanist/lit-review-starter',
        description: 'AI-assisted academic literature review workflow',
        defaultBranch: 'main',
        commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        htmlUrl: 'https://github.com/agilebotanist/lit-review-starter',
        stars: 100,
        topics: [],
        sizeKb: 200,
        updatedAt: '2026-12-01T00:00:00Z',
      },
      treePaths: ['README.md', 'tests/verify.sh', 'uv.lock'],
      files: {
        'README.md': `# Literature Review Starter
Requires Node.js 18 or later, uv, and either OpenAI Codex CLI or Claude Code.
Configure the paper-search MCP server:
\`\`\`bash
codex mcp add paper-search -- uvx paper-search-mcp
bash tests/verify.sh
\`\`\`
`,
      },
    });

    const result = analyzeRepositorySnapshot(snap);
    expect(result.projectType).toBe('ai-agent-workflow');
    const ids = result.requirements.map((r) => r.softwareId);
    expect(ids).toContain('nodejs');
    expect(ids).toContain('uv');
    expect(ids).toContain('git');
    expect(ids).toContain('codex');
    expect(ids).toContain('claude-code');

    const codex = result.requirements.find((r) => r.softwareId === 'codex')!;
    const claude = result.requirements.find((r) => r.softwareId === 'claude-code')!;
    expect(codex.status).toBe('alternative');
    expect(claude.status).toBe('alternative');
    expect(codex.selected).toBe(true);
    expect(claude.selected).toBe(false);
    expect(result.mcpConfigs.some((m) => m.serverName === 'paper-search')).toBe(true);
  });

  it('detects React web app, Python app, Docker app, Java app, CLI, Library, Docs-only, Incomplete, and macOS-only', () => {
    const reactApp = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['package.json', 'README.md'],
        files: {
          'package.json': JSON.stringify({ dependencies: { react: '^18.0.0' }, scripts: { dev: 'vite', test: 'vitest' } }),
          'README.md': '# React App',
        },
      })
    );
    expect(reactApp.projectType).toBe('web-app');
    expect(reactApp.frameworks).toContain('React');

    const pyApp = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['requirements.txt', 'app.py', 'README.md'],
        files: { 'requirements.txt': 'fastapi==0.115.0\nuvicorn', 'README.md': '```bash\npython app.py\n```' },
      })
    );
    expect(pyApp.projectType).toBe('python-app');
    expect(pyApp.requirements.some((r) => r.softwareId === 'python')).toBe(true);

    const dockerApp = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['docker-compose.yml', 'README.md'],
        files: { 'docker-compose.yml': 'services:\n  db:\n    image: postgres:16', 'README.md': '# Docker Stack' },
      })
    );
    expect(dockerApp.projectType).toBe('docker-app');
    expect(dockerApp.externalServices).toContain('PostgreSQL');

    const javaApp = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['pom.xml', 'README.md'],
        files: { 'pom.xml': '<project></project>', 'README.md': '# Java Service' },
      })
    );
    expect(javaApp.projectType).toBe('java-app');

    const cliApp = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['package.json', 'README.md'],
        files: { 'package.json': JSON.stringify({ bin: { mycli: './bin.js' } }), 'README.md': '# CLI Tool' },
      })
    );
    expect(cliApp.projectType).toBe('cli-tool');

    const libRepo = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['package.json', 'README.md'],
        files: { 'package.json': JSON.stringify({ main: 'dist/index.js' }), 'README.md': '# Helper Library' },
      })
    );
    expect(libRepo.projectType).toBe('library');
    expect(libRepo.isExecutable).toBe(false);

    const docsOnly = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md', 'GUIDE.md'],
        files: { 'README.md': '# Awesome Study Notes' },
      })
    );
    expect(docsOnly.projectType).toBe('documentation');
    expect(docsOnly.isExecutable).toBe(false);

    const incomplete = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['mystery.bin'],
        files: {},
      })
    );
    expect(incomplete.analysisConfidence).toBe('low');

    const macOnly = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md', 'Package.swift'],
        files: { 'README.md': 'This utility is macOS only and requires Xcode.' },
      })
    );
    expect(macOnly.supportedOS).toEqual(['macos']);
  });

  it('automatically includes nodejs as required when codex or claude-code is detected without package.json', () => {
    const codexOnly = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md'],
        files: {
          'README.md': '# Agent Starter\nRun with OpenAI Codex CLI (`codex`).',
        },
      })
    );
    const codexNode = codexOnly.requirements.find((r) => r.softwareId === 'nodejs');
    expect(codexOnly.requirements.some((r) => r.softwareId === 'codex')).toBe(true);
    expect(codexNode).toBeDefined();
    expect(codexNode?.status).toBe('required');
    expect(codexNode?.selected).toBe(true);
    expect(codexNode?.evidence[0]?.reason).toMatch(/npm-based CLI tool/i);

    const claudeOnly = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md'],
        files: {
          'README.md': '# Claude Workflow\nUse Claude Code to run tasks.',
        },
      })
    );
    const claudeNode = claudeOnly.requirements.find((r) => r.softwareId === 'nodejs');
    expect(claudeOnly.requirements.some((r) => r.softwareId === 'claude-code')).toBe(true);
    expect(claudeNode).toBeDefined();
    expect(claudeNode?.status).toBe('required');
    expect(claudeNode?.selected).toBe(true);
    expect(claudeNode?.evidence[0]?.reason).toMatch(/npm-based CLI tool/i);
  });

  it('detects Python from nested source/requirements.txt and from .ipynb / .py fallback without requirements.txt', () => {
    const nestedReq = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md', 'source/requirements.txt'],
        files: {
          'README.md': '# Nested Python Project',
          'source/requirements.txt': 'numpy==2.1.0\npandas==2.2.0',
        },
      })
    );
    const nestedPy = nestedReq.requirements.find((r) => r.softwareId === 'python');
    expect(nestedReq.projectType).toBe('python-app');
    expect(nestedPy).toBeDefined();
    expect(nestedPy?.status).toBe('required');
    expect(nestedPy?.evidence[0]?.sourceFile).toBe('source/requirements.txt');

    const notebookFallback = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md', 'source/analysis.ipynb', 'source/helpers.py'],
        files: {
          'README.md': '# Data Analysis Notebooks',
        },
      })
    );
    const nbPy = notebookFallback.requirements.find((r) => r.softwareId === 'python');
    expect(notebookFallback.projectType).toBe('python-app');
    expect(notebookFallback.frameworks).toContain('Jupyter Notebook');
    expect(nbPy).toBeDefined();
    expect(nbPy?.status).toBe('required');
    expect(nbPy?.evidence[0]?.sourceFile).toBe('source/analysis.ipynb');

    const pyOnlyFallback = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['README.md', 'source/train.py'],
        files: {
          'README.md': '# Training Scripts',
        },
      })
    );
    const pyOnly = pyOnlyFallback.requirements.find((r) => r.softwareId === 'python');
    expect(pyOnlyFallback.projectType).toBe('python-app');
    expect(pyOnlyFallback.frameworks).not.toContain('Jupyter Notebook');
    expect(pyOnly).toBeDefined();
    expect(pyOnly?.status).toBe('required');
    expect(pyOnly?.evidence[0]?.sourceFile).toBe('source/train.py');
  });

  it('filters out common English stopwords when extracting MCP server names', () => {
    const res = analyzeRepositorySnapshot(
      makeSnapshot({
        treePaths: ['AGENTS.md', 'README.md'],
        files: {
          'AGENTS.md': 'Run workflows without MCP or with MCP, using MCP, or optional MCP server setup.',
          'README.md': 'Configure paper-search MCP for literature lookup.',
        },
      })
    );
    const names = res.mcpConfigs.map((m) => m.serverName);
    expect(names).toContain('paper-search');
    expect(names).not.toContain('without');
    expect(names).not.toContain('with');
    expect(names).not.toContain('using');
    expect(names).not.toContain('optional');
  });
});
