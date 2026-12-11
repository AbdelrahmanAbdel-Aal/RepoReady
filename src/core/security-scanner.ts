import type {
  AuditPlatformScope,
  AuditRiskLevel,
  AuditSeverity,
  OfficialSourceVerification,
  RepositoryAnalysis,
  SecurityAuditFinding,
  SecurityAuditReport,
} from '../types';
import type { RepoSnapshot } from './github-client';
import { isTrustedHttpsUrl } from './security-validator';
import { getPlatformTarget } from './software-registry';

export interface SecurityScanContext {
  snapshot: RepoSnapshot;
  analysis: RepositoryAnalysis;
  fetchFn?: typeof fetch;
}

interface OsvQueryItem {
  package: { name: string; ecosystem: string };
  version?: string;
}

interface OsvBatchResponse {
  results?: Array<{
    vulns?: Array<{
      id: string;
      aliases?: string[];
      summary?: string;
      database_specific?: { severity?: string };
    }>;
  }>;
}

const LOCKFILE_NAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'uv.lock',
  'cargo.lock',
  'go.sum',
]);

const MANIFEST_NAMES = new Set([
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'cargo.toml',
  'go.mod',
  'pom.xml',
]);

const TRUSTED_BINARY_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'releases.hashicorp.com',
  'nodejs.org',
  'python.org',
  'www.python.org',
  'rustup.rs',
  'static.rust-lang.org',
  'go.dev',
  'dl.google.com',
  'download.docker.com',
  'desktop.docker.com',
]);

interface ScriptRule {
  id: string;
  pattern: RegExp;
  severity: AuditSeverity;
  title: string;
  description: string;
  platform: AuditPlatformScope;
}

const SCRIPT_RISK_RULES: ScriptRule[] = [
  {
    id: 'remote-pipe-shell',
    pattern: /(?:curl|wget)\s+[^\n|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i,
    severity: 'critical',
    title: 'Remote Script Pipe-to-Shell',
    description: 'Downloads and executes remote shell code directly without verification.',
    platform: 'linux',
  },
  {
    id: 'remote-ps-iex',
    pattern: /(?:iex\s*\(\s*irm|irm\s+[^\n|]*\|\s*iex|Invoke-Expression\s*\([^\n]*DownloadString)/i,
    severity: 'critical',
    title: 'Remote PowerShell Dynamic Execution',
    description: 'Downloads and executes remote PowerShell payload directly in memory.',
    platform: 'windows',
  },
  {
    id: 'ps-encoded-command',
    pattern: /powershell(?:\.exe)?\s+[^\n]*-(?:enc|encodedcommand)\b|FromBase64String\s*\(/i,
    severity: 'critical',
    title: 'Obfuscated PowerShell Payload',
    description: 'Uses Base64-encoded PowerShell execution, a common malware obfuscation technique.',
    platform: 'windows',
  },
  {
    id: 'base64-decode-exec',
    pattern: /base64\s+(?:-d|--decode)\b[^\n]*(?:\|\s*(?:ba)?sh|\|\s*python|eval)/i,
    severity: 'critical',
    title: 'Base64 Obfuscated Shell Execution',
    description: 'Decodes Base64 payload and pipes or evaluates it in a shell.',
    platform: 'all',
  },
  {
    id: 'dynamic-eval-exec',
    pattern: /\b(?:eval|exec)\s*\(\s*(?:compile|__import__|base64|urllib|requests|fetch|atob)/i,
    severity: 'high',
    title: 'Dynamic Obfuscated Code Evaluation',
    description: 'Evaluates dynamically decoded or network-fetched code.',
    platform: 'all',
  },
  {
    id: 'credential-harvesting',
    pattern: /(?:~\/\.ssh|\$HOME\/\.ssh|~\/\.aws|\$HOME\/\.aws|\.npmrc|id_rsa|wallet\.dat|Login Data)/i,
    severity: 'critical',
    title: 'Sensitive Credential Path Access',
    description: 'References local SSH keys, cloud credentials, npm tokens, or browser/wallet stores.',
    platform: 'all',
  },
];

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'GitHub Classic Token', pattern: /\bghp_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitHub Fine-Grained Token', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'OpenAI / Secret API Key', pattern: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: 'AWS Access Key ID', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Private Key Material', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

function cleanSemver(raw: string): string | undefined {
  const m = raw.trim().match(/(\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.]+)?)/);
  return m?.[1];
}

function extractOsvQueries(
  files: Record<string, string>
): Array<{ query: OsvQueryItem; filePath: string }> {
  const queries: Array<{ query: OsvQueryItem; filePath: string }> = [];

  for (const [filePath, content] of Object.entries(files)) {
    const base = filePath.toLowerCase().split('/').pop() ?? '';

    if (base === 'package.json') {
      try {
        const parsed = JSON.parse(content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const deps = { ...(parsed.dependencies ?? {}), ...(parsed.devDependencies ?? {}) };
        for (const [name, ver] of Object.entries(deps)) {
          const version = cleanSemver(ver);
          queries.push({
            filePath,
            query: version ? { package: { name, ecosystem: 'npm' }, version } : { package: { name, ecosystem: 'npm' } },
          });
        }
      } catch {
        // ignore malformed package.json
      }
    } else if (base === 'requirements.txt') {
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('-')) continue;
        const m = trimmed.match(/^([a-zA-Z0-9_.-]+)(?:\[[^\]]+\])?\s*(?:==|>=|<=|~=|!=|>|<)?\s*([0-9][0-9a-zA-Z.*+-]*)?/);
        if (m) {
          const version = m[2] && !m[2].includes('*') ? m[2] : undefined;
          queries.push({
            filePath,
            query: version ? { package: { name: m[1], ecosystem: 'PyPI' }, version } : { package: { name: m[1], ecosystem: 'PyPI' } },
          });
        }
      }
    } else if (base === 'go.mod') {
      for (const line of content.split(/\r?\n/)) {
        const m = line.trim().match(/^(?:require\s+)?([a-zA-Z0-9.-]+\/[^\s]+)\s+(v\d+\.\d+\.\d+[^\s]*)/);
        if (m) {
          queries.push({
            filePath,
            query: { package: { name: m[1], ecosystem: 'Go' }, version: m[2] },
          });
        }
      }
    } else if (base === 'cargo.toml') {
      let inDeps = false;
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('[')) {
          inDeps = /^\[(?:dev-)?dependencies\]/i.test(trimmed);
          continue;
        }
        if (!inDeps || !trimmed || trimmed.startsWith('#')) continue;
        const m = trimmed.match(/^([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]+)"|\{[^}]*version\s*=\s*"([^"]+)")/);
        if (m) {
          const version = cleanSemver(m[2] ?? m[3] ?? '');
          queries.push({
            filePath,
            query: version ? { package: { name: m[1], ecosystem: 'crates.io' }, version } : { package: { name: m[1], ecosystem: 'crates.io' } },
          });
        }
      }
    } else if (base === 'pom.xml') {
      const depBlocks = content.matchAll(/<dependency>([\s\S]*?)<\/dependency>/gi);
      for (const block of depBlocks) {
        const group = block[1].match(/<groupId>([^<]+)<\/groupId>/i)?.[1]?.trim();
        const artifact = block[1].match(/<artifactId>([^<]+)<\/artifactId>/i)?.[1]?.trim();
        const version = block[1].match(/<version>([^<]+)<\/version>/i)?.[1]?.trim();
        if (group && artifact) {
          queries.push({
            filePath,
            query:
              version && !version.startsWith('$')
                ? { package: { name: `${group}:${artifact}`, ecosystem: 'Maven' }, version }
                : { package: { name: `${group}:${artifact}`, ecosystem: 'Maven' } },
          });
        }
      }
    }
  }

  return queries.slice(0, 40);
}

function mapOsvSeverity(raw?: string): AuditSeverity {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL') return 'critical';
  if (upper === 'HIGH') return 'high';
  if (upper === 'MODERATE' || upper === 'MEDIUM') return 'medium';
  if (upper === 'LOW') return 'low';
  return 'high';
}

function inspectScriptContent(
  filePath: string,
  content: string,
  findings: SecurityAuditFinding[]
) {
  for (const rule of SCRIPT_RISK_RULES) {
    if (rule.pattern.test(content)) {
      findings.push({
        id: `${rule.id}:${filePath}`,
        severity: rule.severity,
        category: 'script-safety',
        title: rule.title,
        description: rule.description,
        filePath,
        platform: rule.platform,
      });
    }
  }

  // Detect unverified external binary downloads
  const binaryUrls = content.matchAll(/https?:\/\/[^\s"'`)>]+\.(?:exe|dmg|deb|msi|pkg)\b/gi);
  for (const match of binaryUrls) {
    try {
      const parsed = new URL(match[0]);
      const host = parsed.hostname.toLowerCase();
      if (!isTrustedHttpsUrl(match[0]) && !TRUSTED_BINARY_HOSTS.has(host)) {
        findings.push({
          id: `unverified-binary:${filePath}:${host}`,
          severity: 'high',
          category: 'script-safety',
          title: 'Unverified External Binary Download',
          description: `Downloads an executable installer (${parsed.pathname.split('/').pop()}) from unverified host "${host}".`,
          filePath,
          platform: 'all',
        });
      }
    } catch {
      // ignore invalid URLs
    }
  }
}

export async function analyzeRepositorySecurity(
  context: SecurityScanContext
): Promise<SecurityAuditReport> {
  const { snapshot, analysis } = context;
  const fetchFn = context.fetchFn ?? globalThis.fetch;
  const findings: SecurityAuditFinding[] = [];

  let cveScore = 25;
  let scriptSafetyScore = 30;
  let hygieneScore = 25;
  let provenanceScore = 20;

  // --- Check A: Live CVE Lookup via OSV.dev ---
  const osvItems = extractOsvQueries(snapshot.files);
  let osvStatus: 'checked' | 'unavailable' = 'checked';
  let osvVulnerabilityCount = 0;

  if (osvItems.length > 0) {
    try {
      const res = await fetchFn('https://api.osv.dev/v1/querybatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queries: osvItems.map((i) => i.query) }),
      });

      if (!res.ok) {
        throw new Error(`OSV.dev returned ${res.status}`);
      }

      const data = (await res.json()) as OsvBatchResponse;
      const results = data.results ?? [];
      results.forEach((result, idx) => {
        const vulns = result.vulns ?? [];
        if (vulns.length === 0) return;
        const item = osvItems[idx];
        for (const v of vulns.slice(0, 3)) {
          osvVulnerabilityCount++;
          const severity = mapOsvSeverity(v.database_specific?.severity);
          const cveAlias = v.aliases?.find((a) => a.startsWith('CVE-'));
          const vulnId = cveAlias ? `${v.id} (${cveAlias})` : v.id;
          findings.push({
            id: `osv:${item.query.package.name}:${v.id}`,
            severity,
            category: 'cve',
            title: `Known Vulnerability in ${item.query.package.name}: ${vulnId}`,
            description: v.summary ?? `OSV.dev reported ${vulnId} for ${item.query.package.ecosystem} package ${item.query.package.name}.`,
            filePath: item.filePath,
            platform: 'all',
          });
          cveScore -= severity === 'critical' ? 10 : severity === 'high' ? 6 : severity === 'medium' ? 3 : 1;
        }
      });
    } catch {
      osvStatus = 'unavailable';
      findings.push({
        id: 'osv-unavailable',
        severity: 'info',
        category: 'cve',
        title: 'Live CVE Database Unavailable',
        description: 'Could not reach OSV.dev (offline or rate-limited). Static security checks completed.',
        platform: 'all',
      });
    }
  }
  cveScore = Math.max(0, cveScore);

  // --- Check B: Install Hooks & Cross-Platform Script Inspection ---
  for (const [filePath, content] of Object.entries(snapshot.files)) {
    const lower = filePath.toLowerCase();
    const base = lower.split('/').pop() ?? '';

    if (base === 'package.json') {
      try {
        const parsed = JSON.parse(content) as { scripts?: Record<string, string> };
        const scripts = parsed.scripts ?? {};
        for (const hook of ['preinstall', 'install', 'postinstall', 'prepare'] as const) {
          const hookCmd = scripts[hook];
          if (!hookCmd) continue;
          const beforeCount = findings.length;
          inspectScriptContent(`${filePath}#${hook}`, hookCmd, findings);
          if (findings.length === beforeCount) {
            findings.push({
              id: `npm-hook:${filePath}:${hook}`,
              severity: hook === 'prepare' ? 'low' : 'medium',
              category: 'install-hooks',
              title: `npm Lifecycle Hook "${hook}" Detected`,
              description: `Automatically runs "${hookCmd.slice(0, 100)}" during package installation.`,
              filePath,
              platform: 'all',
            });
          }
        }
      } catch {
        // ignore malformed package.json
      }
    }

    const isInspectableScript =
      base === 'setup.py' ||
      base === 'makefile' ||
      base === 'dockerfile' ||
      lower.endsWith('.sh') ||
      lower.endsWith('.command') ||
      lower.endsWith('.ps1') ||
      lower.endsWith('.bat') ||
      lower.endsWith('.cmd');

    if (isInspectableScript) {
      inspectScriptContent(filePath, content, findings);
    }
  }

  for (const f of findings) {
    if (f.category === 'script-safety' || f.category === 'install-hooks') {
      scriptSafetyScore -=
        f.severity === 'critical' ? 20 : f.severity === 'high' ? 10 : f.severity === 'medium' ? 5 : 2;
    }
  }
  scriptSafetyScore = Math.max(0, scriptSafetyScore);

  // --- Check C: Supply-Chain Hygiene & Lockfile Verification ---
  const allPaths = [
    ...snapshot.tree.map((t) => t.path),
    ...Object.keys(snapshot.files),
  ];
  const hasLockfile = allPaths.some((p) => LOCKFILE_NAMES.has(p.toLowerCase().split('/').pop() ?? ''));
  const hasManifest = allPaths.some((p) => MANIFEST_NAMES.has(p.toLowerCase().split('/').pop() ?? ''));

  if (hasManifest && !hasLockfile) {
    findings.push({
      id: 'missing-lockfile',
      severity: 'medium',
      category: 'hygiene',
      title: 'Missing Dependency Lockfile',
      description: 'No lockfile (package-lock.json, yarn.lock, uv.lock, Cargo.lock, go.sum) was found to pin transitive dependencies.',
      platform: 'all',
    });
    hygieneScore -= 8;
  }

  for (const [filePath, content] of Object.entries(snapshot.files)) {
    const base = filePath.toLowerCase().split('/').pop() ?? '';
    if (base === 'package.json') {
      try {
        const parsed = JSON.parse(content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const deps = { ...(parsed.dependencies ?? {}), ...(parsed.devDependencies ?? {}) };
        const unpinned = Object.entries(deps)
          .filter(([, v]) => v === '*' || v.toLowerCase() === 'latest' || v.trim() === '')
          .map(([k]) => k);
        if (unpinned.length > 0) {
          findings.push({
            id: `unpinned-npm:${filePath}`,
            severity: 'medium',
            category: 'hygiene',
            title: 'Unpinned npm Dependency Versions',
            description: `Floating versions (* or latest) found for: ${unpinned.slice(0, 5).join(', ')}.`,
            filePath,
            platform: 'all',
          });
          hygieneScore -= 5;
        }
      } catch {
        // ignore
      }
    } else if (base === 'requirements.txt') {
      const unpinnedPy = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && !l.startsWith('-') && !/[=<>!~@]/.test(l));
      if (unpinnedPy.length > 0) {
        findings.push({
          id: `unpinned-pypi:${filePath}`,
          severity: 'low',
          category: 'hygiene',
          title: 'Unpinned Python Dependencies',
          description: `Unversioned packages in ${filePath}: ${unpinnedPy.slice(0, 5).join(', ')}.`,
          filePath,
          platform: 'all',
        });
        hygieneScore -= 3;
      }
    }

    for (const sec of SECRET_PATTERNS) {
      if (sec.pattern.test(content)) {
        findings.push({
          id: `secret:${filePath}:${sec.name}`,
          severity: 'critical',
          category: 'hygiene',
          title: `Hardcoded ${sec.name} Detected`,
          description: `Potential secret or private key material committed in ${filePath}.`,
          filePath,
          platform: 'all',
        });
        hygieneScore -= 15;
      }
    }
  }

  const committedEnv = allPaths.find((p) => {
    const lower = p.toLowerCase();
    return lower === '.env' || lower.endsWith('/.env');
  });
  if (committedEnv) {
    findings.push({
      id: `committed-env:${committedEnv}`,
      severity: 'high',
      category: 'hygiene',
      title: 'Committed .env File Detected',
      description: 'A real .env file is committed in the repository tree, which may expose secrets or overwrite local configuration.',
      filePath: committedEnv,
      platform: 'all',
    });
    hygieneScore -= 8;
  }
  hygieneScore = Math.max(0, hygieneScore);

  // --- Check D: Official Package Source Verification & Repo Provenance ---
  const officialSources: OfficialSourceVerification[] = analysis.requirements
    .filter((r) => r.registryEntry)
    .map((r) => {
      const entry = r.registryEntry!;
      const win = getPlatformTarget(entry, 'windows', 'x64');
      const mac = getPlatformTarget(entry, 'macos', 'arm64');
      const lin = getPlatformTarget(entry, 'linux', 'x64');
      const windowsWinget = win?.wingetId;
      const macosBrew = mac?.brewFormula ?? (mac?.brewCask ? `cask:${mac.brewCask}` : undefined);
      const linuxPackages = [lin?.aptPackage, lin?.dnfPackage, lin?.pacmanPackage].filter(Boolean).join(' / ') || undefined;
      const npmGlobalPackage = win?.npmGlobalPackage ?? mac?.npmGlobalPackage ?? lin?.npmGlobalPackage;

      return {
        softwareId: entry.id,
        name: entry.name,
        windowsWinget,
        macosBrew,
        linuxPackages,
        npmGlobalPackage,
        officialPage: entry.homepage,
        verified: Boolean(windowsWinget || macosBrew || linuxPackages || npmGlobalPackage),
      };
    });

  if (!snapshot.metadata.license) {
    findings.push({
      id: 'missing-license',
      severity: 'low',
      category: 'provenance',
      title: 'No Open-Source License Specified',
      description: 'Repository metadata does not specify a software license.',
      platform: 'all',
    });
    provenanceScore -= 5;
  }

  if (snapshot.metadata.stars < 5) {
    findings.push({
      id: 'low-stars',
      severity: 'info',
      category: 'provenance',
      title: 'Low Community Adoption',
      description: `Repository currently has ${snapshot.metadata.stars} GitHub star(s); review code carefully before running.`,
      platform: 'all',
    });
    provenanceScore -= 3;
  }

  const updatedMs = Date.parse(snapshot.metadata.updatedAt);
  const twoYearsMs = 2 * 365 * 24 * 60 * 60 * 1000;
  if (!Number.isNaN(updatedMs) && Date.now() - updatedMs > twoYearsMs) {
    findings.push({
      id: 'stale-repo',
      severity: 'low',
      category: 'provenance',
      title: 'Inactive Repository',
      description: `Last updated on ${snapshot.metadata.updatedAt.slice(0, 10)} (over 2 years ago).`,
      platform: 'all',
    });
    provenanceScore -= 4;
  }
  provenanceScore = Math.max(0, provenanceScore);

  let trustScore = Math.max(0, Math.min(100, cveScore + scriptSafetyScore + hygieneScore + provenanceScore));
  const hasCritical = findings.some((f) => f.severity === 'critical');
  if (hasCritical) {
    trustScore = Math.min(trustScore, 45);
  }

  const riskLevel: AuditRiskLevel =
    trustScore >= 80 ? 'low' : trustScore >= 50 ? 'moderate' : 'high';

  return {
    trustScore,
    riskLevel,
    categoryScores: {
      cve: cveScore,
      scriptSafety: scriptSafetyScore,
      hygiene: hygieneScore,
      provenance: provenanceScore,
    },
    osvStatus,
    osvQueriedCount: osvItems.length,
    osvVulnerabilityCount,
    findings,
    officialSources,
    hasLockfile,
    auditedAt: new Date().toISOString(),
  };
}

export function formatRiskLabel(riskLevel: AuditRiskLevel): string {
  if (riskLevel === 'low') return 'Safe';
  if (riskLevel === 'moderate') return 'Medium';
  return 'Not Safe';
}

export function generateSecurityAuditMarkdown(
  analysis: RepositoryAnalysis,
  audit: SecurityAuditReport
): string {
  const riskLabel = formatRiskLabel(audit.riskLevel);

  const findingsMd =
    audit.findings.length === 0
      ? '- No security issues or warnings detected.'
      : audit.findings
          .map(
            (f) =>
              `- **[${f.severity.toUpperCase()}]** ${f.title}${f.filePath ? ` (\`${f.filePath}\`)` : ''} — ${f.description}`
          )
          .join('\n');

  const sourcesMd =
    audit.officialSources.length === 0
      ? '- No external software packages detected.'
      : audit.officialSources
          .map(
            (s) =>
              `- **${s.name}** (${s.verified ? 'Verified Official Source' : 'Manual Page'}): WinGet=\`${s.windowsWinget ?? 'N/A'}\` | Homebrew=\`${s.macosBrew ?? 'N/A'}\` | Linux=\`${s.linuxPackages ?? 'N/A'}\` | npm=\`${s.npmGlobalPackage ?? 'N/A'}\``
          )
          .join('\n');

  return `# RepoReady Pre-Execution Security Audit

- **Repository:** ${analysis.repo.fullName}
- **Pinned Commit:** \`${analysis.repo.commitSha}\`
- **Audited At:** ${audit.auditedAt}
- **Trust Score:** **${riskLabel} (${audit.trustScore}/100)**
- **OSV.dev CVE Check:** ${audit.osvStatus === 'checked' ? `Checked ${audit.osvQueriedCount} dependencies (${audit.osvVulnerabilityCount} vulnerabilities found)` : 'Unavailable (offline or rate-limited)'}

## Category Breakdown
| Category | Score |
| :--- | :---: |
| CVE Vulnerabilities | ${audit.categoryScores.cve} / 25 |
| Script & Hook Safety | ${audit.categoryScores.scriptSafety} / 30 |
| Supply-Chain Hygiene | ${audit.categoryScores.hygiene} / 25 |
| Repository Provenance | ${audit.categoryScores.provenance} / 20 |

## Security Findings
${findingsMd}

## Verified Official Software Sources (Windows / macOS / Linux)
${sourcesMd}
`;
}
