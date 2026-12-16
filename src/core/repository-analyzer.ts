import type {
  ProjectType,
  RepositoryAnalysis,
  SecurityFinding,
} from '../types';
import type { RepoSnapshot } from './github-client';
import { runRuleBasedDetection } from './dependency-detector';
import { detectRepoNextSteps } from './repo-archetype';
import { auditSecurityFindings } from './security-validator';

/**
 * Extension point for Phase 3 optional AI-assisted repository analysis.
 * Initial release runs 100% locally with deterministic rule-based analysis.
 */
export interface OptionalAIAnalyzerAdapter {
  name: string;
  enhance(snapshot: RepoSnapshot, base: RepositoryAnalysis): Promise<RepositoryAnalysis>;
}

function inferProjectType(snapshot: RepoSnapshot, reqIds: Set<string>, frameworks: Set<string>, hasAgents: boolean): {
  projectType: ProjectType;
  isExecutable: boolean;
} {
  const paths = snapshot.tree.map((t) => t.path.toLowerCase());
  const codeFiles = paths.filter((p) => /\.(ts|tsx|js|jsx|py|java|rs|go|cs|cpp|c|sh|rb)$/.test(p));
  const docFiles = paths.filter((p) => /\.(md|rst|txt)$/.test(p));

  if (hasAgents) {
    return { projectType: 'ai-agent-workflow', isExecutable: true };
  }
  if (codeFiles.length === 0 && docFiles.length > 0 && reqIds.size === 0) {
    return { projectType: 'documentation', isExecutable: false };
  }
  if (frameworks.has('React') || frameworks.has('Next.js') || frameworks.has('Vite') || frameworks.has('Vue') || frameworks.has('Streamlit')) {
    return { projectType: 'web-app', isExecutable: true };
  }
  if (reqIds.has('docker') && reqIds.size === 1) {
    return { projectType: 'docker-app', isExecutable: true };
  }

  // Check if Node.js or Python package looks like a library without start/dev scripts
  const pkgRaw = snapshot.files['package.json'];
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string>; bin?: unknown; main?: string; exports?: unknown };
      if (pkg.bin) return { projectType: 'cli-tool', isExecutable: true };
      if (!pkg.scripts?.start && !pkg.scripts?.dev && (pkg.main || pkg.exports)) {
        return { projectType: 'library', isExecutable: false };
      }
      return { projectType: 'node-app', isExecutable: true };
    } catch {
      // fall through
    }
  }

  if (reqIds.has('python') || reqIds.has('uv')) {
    const hasEntry = paths.some((p) => /^(main|app|run|cli|server)\.py$/.test(p));
    const hasSrcLib = paths.some((p) => p.startsWith('src/') && p.endsWith('__init__.py'));
    if (!hasEntry && hasSrcLib && snapshot.files['pyproject.toml']) {
      return { projectType: 'library', isExecutable: false };
    }
    return { projectType: 'python-app', isExecutable: true };
  }
  if (reqIds.has('java')) return { projectType: 'java-app', isExecutable: true };
  if (reqIds.has('rust')) return { projectType: 'rust-app', isExecutable: true };
  if (reqIds.has('go')) return { projectType: 'go-app', isExecutable: true };
  if (reqIds.has('dotnet')) return { projectType: 'dotnet-app', isExecutable: true };

  return { projectType: 'unknown', isExecutable: false };
}

function extractPurpose(snapshot: RepoSnapshot): string {
  if (snapshot.metadata.description?.trim()) {
    return snapshot.metadata.description.trim();
  }
  const readmeEntry = Object.entries(snapshot.files).find(([p]) => p.toLowerCase() === 'readme.md');
  if (readmeEntry) {
    const lines = readmeEntry[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('![') && !l.startsWith('[![') && !l.startsWith('<'));
    if (lines[0]) return lines[0].slice(0, 220);
  }
  return 'No project description was provided in the repository metadata or README.';
}

export function analyzeRepositorySnapshot(snapshot: RepoSnapshot): RepositoryAnalysis {
  const acc = runRuleBasedDetection({
    files: snapshot.files,
    treePaths: snapshot.tree.map((t) => t.path),
    description: snapshot.metadata.description,
    primaryLanguage: snapshot.metadata.language,
  });

  const requirements = Array.from(acc.requirements.values());
  const reqIds = new Set(requirements.map((r) => r.softwareId));
  const hasAgents = requirements.some((r) => r.registryEntry?.category === 'ai-agent');

  const { projectType, isExecutable } = inferProjectType(snapshot, reqIds, acc.frameworks, hasAgents);

  // If this is an AI coding agent workflow, provide clean launch commands for the selected agent
  if (projectType === 'ai-agent-workflow' && acc.launchCommands.length === 0) {
    if (reqIds.has('codex')) {
      acc.launchCommands.push({
        label: 'Launch OpenAI Codex CLI inside project folder',
        command: 'codex',
        sourceFile: 'Documented AI agent workflow',
        safe: true,
        requiresApproval: false,
      });
    }
    if (reqIds.has('claude-code')) {
      acc.launchCommands.push({
        label: 'Launch Claude Code inside project folder',
        command: 'claude',
        sourceFile: 'Documented AI agent workflow',
        safe: true,
        requiresApproval: false,
      });
    }
  }

  const completenessNotes: string[] = [];
  if (snapshot.truncatedTree) {
    completenessNotes.push('Large repository: GitHub truncated the file tree, so analysis focused on top-level configuration and documentation files.');
  }
  const hasReadme = Object.keys(snapshot.files).some((f) => f.toLowerCase().includes('readme'));
  if (!hasReadme) {
    completenessNotes.push('No README file was found; setup instructions may be incomplete.');
  }
  if (projectType === 'library') {
    completenessNotes.push('This repository appears to be a reusable library/package rather than a standalone application.');
  }
  if (projectType === 'documentation') {
    completenessNotes.push('This repository contains documentation or reference content with no executable runtime required.');
  }
  if (isExecutable && acc.launchCommands.length === 0) {
    completenessNotes.push('No verified launch command was detected automatically. Review the repository README for usage instructions.');
  }

  let analysisConfidence: 'high' | 'partial' | 'low' = 'high';
  if (!hasReadme && requirements.length === 0) {
    analysisConfidence = 'low';
  } else if (completenessNotes.length > 0 || (isExecutable && acc.launchCommands.length === 0)) {
    analysisConfidence = 'partial';
  }

  const allCommands = [...acc.installCommands, ...acc.verifyCommands, ...acc.launchCommands];
  const securityWarnings: SecurityFinding[] = auditSecurityFindings(allCommands);

  if (acc.accountsAndKeys.size > 0) {
    securityWarnings.push({
      severity: 'info',
      title: 'External Accounts or API Keys Required',
      detail: 'This project references external API keys or accounts. RepoReady never collects or transmits your credentials.',
    });
  }

  const hasSafeLaunchCommand = acc.launchCommands.some((c) => c.safe);
  const isPythonRepo = reqIds.has('python') || reqIds.has('uv');
  const hasPythonEntry =
    isPythonRepo &&
    snapshot.tree.some((entry) => {
      const base = (entry.path.split('/').pop() ?? '').toLowerCase();
      return /^(main|app|run|cli|server|streamlit_app|manage)\.py$/.test(base);
    });
  const hasRunnableEntry = isExecutable && (hasSafeLaunchCommand || projectType === 'ai-agent-workflow' || hasPythonEntry);

  const baseAnalysis: RepositoryAnalysis = {
    repo: snapshot.metadata,
    analyzedAt: new Date().toISOString(),
    analysisConfidence,
    completenessNotes,
    purpose: extractPurpose(snapshot),
    projectType,
    isExecutable,
    supportedOS: Array.from(acc.supportedOS),
    osNotes: Array.from(acc.osNotes),
    requirements,
    frameworks: Array.from(acc.frameworks),
    externalServices: Array.from(acc.externalServices),
    envVariables: Array.from(acc.envVariables.values()),
    accountsAndKeys: Array.from(acc.accountsAndKeys),
    mcpConfigs: acc.mcpConfigs,
    installCommands: acc.installCommands,
    verifyCommands: acc.verifyCommands,
    launchCommands: acc.launchCommands,
    manualSteps: Array.from(acc.manualSteps),
    inspectedFiles: Object.keys(snapshot.files).sort(),
    securityWarnings,
    hasRunnableEntry,
    ...(snapshot.isReleaseUrl ? { isReleaseUrl: true } : {}),
  };

  baseAnalysis.nextSteps = detectRepoNextSteps(snapshot, baseAnalysis);
  return baseAnalysis;
}
