import type { RepoCoordinates, RepoMetadata } from '../types';

export interface GitHubTreeEntry {
  path: string;
  type: 'blob' | 'tree';
  size?: number;
}

export interface RepoSnapshot {
  metadata: RepoMetadata;
  tree: GitHubTreeEntry[];
  truncatedTree: boolean;
  files: Record<string, string>;
  releasesCount: number;
  isReleaseUrl?: boolean;
}

export class GitHubApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly isRateLimit = false
  ) {
    super(message);
    this.name = 'GitHubApiError';
  }
}

const TARGET_FILES = new Set([
  'readme.md',
  'readme',
  'install.md',
  'setup.md',
  'contributing.md',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'requirements.txt',
  'pyproject.toml',
  'setup.py',
  'uv.lock',
  'poetry.lock',
  'pipfile',
  'environment.yml',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'makefile',
  'cargo.toml',
  'cargo.lock',
  'go.mod',
  'go.sum',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'cmakelists.txt',
  'pubspec.yaml',
  'platformio.ini',
  'app.json',
  '.env.example',
  '.env.template',
  '.env.sample',
  '.nvmrc',
  '.node-version',
  '.python-version',
  '.tool-versions',
  '.mcp.json',
  'mcp.json',
  'codex.md',
  'claude.md',
  'agents.md',
]);

const MAX_FILE_BYTES = 150_000;
const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheRecord {
  timestamp: number;
  snapshot: RepoSnapshot;
}

const memoryCache = new Map<string, CacheRecord>();

export function normalizeGitHubToken(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^(bearer|token)\s+/i, '').trim();
  return cleaned || undefined;
}

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const cleanToken = normalizeGitHubToken(token);
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}

async function fetchJson<T>(url: string, token?: string): Promise<T> {
  const hasToken = Boolean(normalizeGitHubToken(token));
  const res = await fetch(url, { headers: buildHeaders(token) });
  if (!res.ok) {
    if (res.status === 401) {
      throw new GitHubApiError(
        'GitHub token is invalid, expired, or revoked. Clear it or paste a new token in Settings.',
        401
      );
    }
    const remaining = res.headers.get('x-ratelimit-remaining');
    const isRateLimit = res.status === 403 && remaining === '0';
    if (isRateLimit) {
      throw new GitHubApiError(
        'GitHub API rate limit reached (60 unauthenticated requests/hour). Add a read-only GitHub token in Settings or try again later.',
        403,
        true
      );
    }
    if (res.status === 403) {
      throw new GitHubApiError(
        'Access denied by GitHub. Ensure your token has Contents: Read-only permission for this repository.',
        403
      );
    }
    if (res.status === 404) {
      throw new GitHubApiError(
        hasToken
          ? 'Repository not found or your GitHub token does not have access to it (for fine-grained tokens, ensure the repo is selected and Contents: Read-only is enabled).'
          : 'Repository not found or is private. RepoReady analyzes public GitHub repositories.',
        404
      );
    }
    throw new GitHubApiError(`GitHub API error (${res.status}): ${res.statusText}`, res.status);
  }
  return (await res.json()) as T;
}

async function fetchRawFile(
  owner: string,
  repo: string,
  ref: string,
  filePath: string,
  token?: string
): Promise<string | null> {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(ref)}/${encodedPath}`;
  const cleanToken = normalizeGitHubToken(token);
  try {
    const res = await fetch(
      rawUrl,
      cleanToken ? { headers: { Authorization: `Bearer ${cleanToken}` } } : undefined
    );
    if (res.ok) {
      const text = await res.text();
      return text.slice(0, MAX_FILE_BYTES);
    }
    if (cleanToken) {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;
      const apiRes = await fetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github.raw+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: `Bearer ${cleanToken}`,
        },
      });
      if (apiRes.ok) {
        const text = await apiRes.text();
        return text.slice(0, MAX_FILE_BYTES);
      }
    }
    return null;
  } catch {
    return null;
  }
}

const SUBFOLDER_MANIFESTS = new Set([
  'requirements.txt',
  'pyproject.toml',
  'uv.lock',
  'pipfile',
  'environment.yml',
  'package.json',
  'dockerfile',
  'docker-compose.yml',
  'cargo.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
]);

export function selectFilesToInspect(tree: GitHubTreeEntry[]): string[] {
  const rootSelected: string[] = [];
  const nestedSelected: string[] = [];

  for (const entry of tree) {
    if (entry.type !== 'blob') continue;
    if (entry.size && entry.size > MAX_FILE_BYTES) continue;

    const lower = entry.path.toLowerCase();
    const baseName = lower.split('/').pop() ?? lower;
    const depth = entry.path.split('/').length;

    const isRootTarget = depth === 1 && TARGET_FILES.has(baseName);
    if (isRootTarget) {
      rootSelected.push(entry.path);
      continue;
    }

    const isSubfolderManifest = depth <= 3 && SUBFOLDER_MANIFESTS.has(baseName);
    const isDocsGuide =
      depth <= 2 &&
      (lower.startsWith('docs/') || lower.startsWith('doc/')) &&
      (baseName.includes('install') || baseName.includes('setup') || baseName.includes('getting-started') || baseName === 'readme.md');
    const isWorkflow = lower.startsWith('.github/workflows/') && (lower.endsWith('.yml') || lower.endsWith('.yaml'));
    const isCsproj = depth <= 2 && lower.endsWith('.csproj');
    const isInstallScript =
      depth <= 2 &&
      (lower.endsWith('.sh') || lower.endsWith('.command') || lower.endsWith('.ps1') || lower.endsWith('.bat'));

    if (isSubfolderManifest || isDocsGuide || isWorkflow || isCsproj || isInstallScript) {
      nestedSelected.push(entry.path);
    }
  }

  // Prioritize root files first and cap to 24 files to keep analysis fast and respect rate limits
  return [...rootSelected, ...nestedSelected].slice(0, 24);
}

export async function fetchRepoSnapshot(
  coords: RepoCoordinates,
  token?: string,
  bypassCache = false
): Promise<RepoSnapshot> {
  const cleanToken = normalizeGitHubToken(token);
  const cacheKey = `${coords.owner}/${coords.repo}@${coords.branch ?? 'default'}`.toLowerCase();
  if (!bypassCache) {
    const cached = memoryCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return coords.isReleaseUrl ? { ...cached.snapshot, isReleaseUrl: true } : cached.snapshot;
    }
  }

  const repoUrl = `https://api.github.com/repos/${encodeURIComponent(coords.owner)}/${encodeURIComponent(coords.repo)}`;
  const repoJson = await fetchJson<{
    name: string;
    full_name: string;
    description: string | null;
    default_branch: string;
    html_url: string;
    homepage: string | null;
    license: { spdx_id?: string; name?: string } | null;
    stargazers_count: number;
    language: string | null;
    topics?: string[];
    size: number;
    updated_at: string;
  }>(repoUrl, cleanToken);

  const branch = coords.branch || repoJson.default_branch;
  const branchJson = await fetchJson<{ commit: { sha: string } }>(
    `${repoUrl}/branches/${encodeURIComponent(branch)}`,
    cleanToken
  );
  const commitSha = branchJson.commit.sha;

  const treeJson = await fetchJson<{ tree: GitHubTreeEntry[]; truncated?: boolean }>(
    `${repoUrl}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`,
    cleanToken
  );

  let releasesCount = 0;
  try {
    const releases = await fetchJson<unknown[]>(`${repoUrl}/releases?per_page=3`, cleanToken);
    releasesCount = releases.length;
  } catch {
    releasesCount = 0;
  }

  const filesToFetch = selectFilesToInspect(treeJson.tree);
  const files: Record<string, string> = {};

  await Promise.all(
    filesToFetch.map(async (filePath) => {
      const content = await fetchRawFile(coords.owner, coords.repo, commitSha, filePath, cleanToken);
      if (content !== null) {
        files[filePath] = content;
      }
    })
  );

  const snapshot: RepoSnapshot = {
    metadata: {
      owner: coords.owner,
      repo: repoJson.name,
      fullName: repoJson.full_name,
      description: repoJson.description ?? '',
      defaultBranch: branch,
      commitSha,
      htmlUrl: repoJson.html_url,
      homepage: repoJson.homepage || undefined,
      license: repoJson.license?.spdx_id || repoJson.license?.name || undefined,
      stars: repoJson.stargazers_count,
      language: repoJson.language || undefined,
      topics: repoJson.topics ?? [],
      sizeKb: repoJson.size,
      updatedAt: repoJson.updated_at,
    },
    tree: treeJson.tree,
    truncatedTree: Boolean(treeJson.truncated),
    files,
    releasesCount,
  };

  memoryCache.set(cacheKey, { timestamp: Date.now(), snapshot });
  return coords.isReleaseUrl ? { ...snapshot, isReleaseUrl: true } : snapshot;
}

export function getPinnedZipArchiveUrl(
  owner: string,
  repo: string,
  commitSha: string,
  token?: string
): string {
  if (normalizeGitHubToken(token)) {
    return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zipball/${encodeURIComponent(commitSha)}`;
  }
  return `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${encodeURIComponent(commitSha)}`;
}
