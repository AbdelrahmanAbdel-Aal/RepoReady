import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchRepoSnapshot,
  getPinnedZipArchiveUrl,
  GitHubApiError,
  normalizeGitHubToken,
  selectFilesToInspect,
} from '../src/core/github-client';
import type { RepoCoordinates } from '../src/types';

const sampleCoords: RepoCoordinates = {
  owner: 'octocat',
  repo: 'private-repo',
  url: 'https://github.com/octocat/private-repo',
};

describe('github-client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports 401, 403 rate-limit, 403 non-rate-limit, and 404 (with/without token) diagnostics clearly', async () => {
    // 401 Invalid/expired token
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 401, statusText: 'Unauthorized' }))
    );
    await expect(fetchRepoSnapshot(sampleCoords, 'bad-token', true)).rejects.toThrowError(
      /invalid, expired, or revoked/i
    );

    // 403 Rate limit
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 403,
          statusText: 'Forbidden',
          headers: { 'x-ratelimit-remaining': '0' },
        })
      )
    );
    await expect(fetchRepoSnapshot(sampleCoords, undefined, true)).rejects.toSatisfy(
      (err: unknown) => err instanceof GitHubApiError && err.isRateLimit && /rate limit/i.test(err.message)
    );

    // 403 Non-rate-limit (permission denied)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 403,
          statusText: 'Forbidden',
          headers: { 'x-ratelimit-remaining': '42' },
        })
      )
    );
    await expect(fetchRepoSnapshot(sampleCoords, 'ghp_test', true)).rejects.toThrowError(
      /Contents: Read-only/i
    );

    // 404 With token
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 404, statusText: 'Not Found' }))
    );
    await expect(fetchRepoSnapshot(sampleCoords, 'ghp_test', true)).rejects.toThrowError(
      /does not have access to it/i
    );

    // 404 Without token
    await expect(fetchRepoSnapshot(sampleCoords, undefined, true)).rejects.toThrowError(
      /RepoReady analyzes public GitHub repositories/i
    );
  });

  it('selects api.github.com zipball when token is provided and codeload.github.com otherwise', () => {
    expect(getPinnedZipArchiveUrl('octocat', 'hello-world', 'abc123')).toBe(
      'https://codeload.github.com/octocat/hello-world/zip/abc123'
    );
    expect(getPinnedZipArchiveUrl('octocat', 'hello-world', 'abc123', '   ')).toBe(
      'https://codeload.github.com/octocat/hello-world/zip/abc123'
    );
    expect(getPinnedZipArchiveUrl('octocat', 'hello-world', 'abc123', ' ghp_secret ')).toBe(
      'https://api.github.com/repos/octocat/hello-world/zipball/abc123'
    );
  });

  it('normalizes tokens and always attaches Authorization: Bearer <token> to fetch requests', async () => {
    expect(normalizeGitHubToken(undefined)).toBeUndefined();
    expect(normalizeGitHubToken('   ')).toBeUndefined();
    expect(normalizeGitHubToken('  ghp_abc123  ')).toBe('ghp_abc123');
    expect(normalizeGitHubToken('github_pat_xyz789')).toBe('github_pat_xyz789');
    expect(normalizeGitHubToken('  Bearer   ghp_abc123  ')).toBe('ghp_abc123');
    expect(normalizeGitHubToken('token github_pat_xyz789')).toBe('github_pat_xyz789');

    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/repos/octocat/private-repo')) {
        return new Response(
          JSON.stringify({
            name: 'private-repo',
            full_name: 'octocat/private-repo',
            description: 'Private',
            default_branch: 'main',
            html_url: 'https://github.com/octocat/private-repo',
            homepage: null,
            license: null,
            stargazers_count: 1,
            language: 'TypeScript',
            topics: [],
            size: 10,
            updated_at: '2026-12-01T00:00:00Z',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/branches/')) {
        return new Response(JSON.stringify({ commit: { sha: 'deadbeef' } }), { status: 200 });
      }
      if (url.includes('/git/trees/')) {
        return new Response(JSON.stringify({ tree: [{ path: 'README.md', type: 'blob' }] }), { status: 200 });
      }
      if (url.includes('/releases')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response('# Private README', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);
    await fetchRepoSnapshot(sampleCoords, '  Bearer github_pat_xyz789  ', true);

    expect(fetchMock).toHaveBeenCalled();
    for (const call of fetchMock.mock.calls) {
      const init = call[1] as RequestInit | undefined;
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.Authorization).toBe('Bearer github_pat_xyz789');
    }
  });

  it('selects subfolder manifests up to depth 3 while prioritizing root files first', () => {
    const picked = selectFilesToInspect([
      { path: 'source/requirements.txt', type: 'blob' },
      { path: 'a/b/c/requirements.txt', type: 'blob' }, // depth 4 -> excluded
      { path: 'README.md', type: 'blob' },
      { path: 'source/env/environment.yml', type: 'blob' }, // depth 3 -> included
    ]);
    expect(picked[0]).toBe('README.md');
    expect(picked).toContain('source/requirements.txt');
    expect(picked).toContain('source/env/environment.yml');
    expect(picked).not.toContain('a/b/c/requirements.txt');
  });
});
