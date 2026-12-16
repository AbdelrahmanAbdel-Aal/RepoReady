import type { RepoCoordinates, SecurityFinding } from '../types';

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  'nodejs.org',
  'www.python.org',
  'python.org',
  'docs.astral.sh',
  'github.com',
  'git-scm.com',
  'www.docker.com',
  'docs.docker.com',
  'adoptium.net',
  'www.rust-lang.org',
  'go.dev',
  'dotnet.microsoft.com',
  'cmake.org',
  'pnpm.io',
  'yarnpkg.com',
  'docs.anthropic.com',
  'codeload.github.com',
]);

const DANGEROUS_COMMAND_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /curl\s+[^|\n]*\|\s*(ba)?sh/i, reason: 'Pipes remote script directly into a shell.' },
  { pattern: /wget\s+[^|\n]*\|\s*(ba)?sh/i, reason: 'Pipes remote script directly into a shell.' },
  { pattern: /\b(iex|invoke-expression)\b/i, reason: 'Executes dynamic PowerShell expressions (Invoke-Expression).' },
  { pattern: /irm\s+[^|\n]*\|\s*iex/i, reason: 'Downloads and executes remote PowerShell script without review.' },
  { pattern: /Set-MpPreference|DisableRealtimeMonitoring|Add-MpPreference/i, reason: 'Attempts to weaken or disable Windows Defender.' },
  { pattern: /\brm\s+-rf\s+\/(\s|$)/i, reason: 'Destructive filesystem deletion command.' },
  { pattern: /\bformat\s+[a-z]:/i, reason: 'Destructive disk formatting command.' },
  { pattern: /powershell\s+.*-enc(odedcommand)?\b/i, reason: 'Obfuscated Base64-encoded PowerShell payload.' },
  { pattern: /\bsudo\s+chmod\s+777\b/i, reason: 'Overly permissive filesystem privilege escalation.' },
  { pattern: /[;&|`$]\s*(nc|ncat|netcat)\b/i, reason: 'Suspicious network listener or reverse shell pattern.' },
  { pattern: /\beval\b/i, reason: 'Dynamic shell evaluation (eval) is not allowed.' },
  { pattern: /\$\([^)]+\)|`[^`]+`/, reason: 'Command substitution injection is not allowed.' },
];

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function parseGitHubRepoUrl(input: string): RepoCoordinates | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return null;

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');

  // Reject reserved GitHub non-repo routes
  const nonRepoOwners = new Set([
    'settings', 'marketplace', 'explore', 'topics', 'trending',
    'notifications', 'issues', 'pulls', 'organizations', 'orgs', 'login', 'signup',
  ]);
  if (nonRepoOwners.has(owner.toLowerCase())) return null;

  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
    return null;
  }

  let branch: string | undefined;
  if (segments[2] === 'tree' && segments[3]) {
    branch = decodeURIComponent(segments.slice(3).join('/'));
  }

  const isReleaseUrl = segments[2]?.toLowerCase() === 'releases';

  return {
    owner,
    repo,
    branch,
    url: `https://github.com/${owner}/${repo}`,
    ...(isReleaseUrl ? { isReleaseUrl: true } : {}),
  };
}

export function isTrustedHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return TRUSTED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function validateCommandSafety(command: string): { safe: boolean; reason?: string } {
  const trimmed = command.trim();
  if (!trimmed) return { safe: false, reason: 'Empty command.' };
  if (trimmed.length > 400) {
    return { safe: false, reason: 'Command exceeds safe length limit (400 chars).' };
  }
  if (/[\r\n\u0000]/.test(trimmed)) {
    return { safe: false, reason: 'Multi-line or null-byte injection detected.' };
  }

  for (const rule of DANGEROUS_COMMAND_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { safe: false, reason: rule.reason };
    }
  }

  return { safe: true };
}

/**
 * Sanitizes ZIP entry paths to prevent path traversal (Zip Slip) and malicious Windows filenames.
 */
export function sanitizeZipEntryPath(entryPath: string): string | null {
  if (!entryPath || entryPath.includes('\u0000')) return null;

  // Normalize backslashes to forward slashes
  const normalized = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return null;

  // Reject Windows drive letters (e.g. C:/...)
  if (/^[a-zA-Z]:/.test(normalized)) return null;

  const parts = normalized.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return null;

  for (const part of parts) {
    if (part === '.' || part === '..') return null;
    if (WINDOWS_RESERVED_NAMES.test(part)) return null;
    if (/[<>:"|?*]/.test(part)) return null;
  }

  return parts.join('/');
}

/**
 * Escapes arbitrary strings before embedding them in generated PowerShell single-quoted literals.
 */
export function escapePowerShellSingleQuote(value: string): string {
  return value.replace(/'/g, "''").replace(/[\r\n\u0000]/g, ' ');
}

/**
 * Escapes arbitrary strings before embedding them in POSIX single-quoted literals.
 */
export function escapePosixSingleQuote(value: string): string {
  return value.replace(/[\r\n\u0000]/g, ' ').replace(/'/g, "'\\''");
}

/**
 * Sanitizes repository names for safe folder / ZIP filenames.
 */
export function sanitizeFolderName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '');
  if (!cleaned || WINDOWS_RESERVED_NAMES.test(cleaned)) {
    return 'repoready-project';
  }
  return cleaned.slice(0, 64);
}

export function auditSecurityFindings(commands: Array<{ command: string; sourceFile: string }>): SecurityFinding[] {
  const findings: SecurityFinding[] = [
    {
      severity: 'info',
      title: 'Untrusted Source Reminder',
      detail: 'GitHub repositories are community-authored code. Review generated setup scripts before approving installations.',
    },
  ];

  for (const item of commands) {
    const check = validateCommandSafety(item.command);
    if (!check.safe) {
      findings.push({
        severity: 'blocked',
        title: 'Blocked Unsafe Command',
        detail: `${check.reason ?? 'Flagged unsafe command'} Command: "${item.command.slice(0, 80)}"`,
        sourceFile: item.sourceFile,
      });
    }
  }

  return findings;
}
