// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGitHubIssue, GITHUB_ISSUES_REPOSITORY } from '@/lib/mcp/github-client';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GitHub issues client', () => {
  it('creates an issue only in the fixed TOPTECH repository', async () => {
    vi.stubEnv('GITHUB_ISSUES_TOKEN', 'test-token');
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          number: 91,
          title: 'Improve MCP issue flow',
          state: 'open',
          html_url: 'https://github.com/your-org/toptech/issues/91',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await createGitHubIssue(
      { title: 'Improve MCP issue flow', body: 'Acceptance criteria', labels: ['admin'] },
      request,
    );

    expect(result).toEqual({
      number: 91,
      title: 'Improve MCP issue flow',
      state: 'open',
      url: 'https://github.com/your-org/toptech/issues/91',
    });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      `https://api.github.com/repos/${GITHUB_ISSUES_REPOSITORY}/issues`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
        body: JSON.stringify({
          title: 'Improve MCP issue flow',
          body: 'Acceptance criteria',
          labels: ['admin'],
        }),
      }),
    );
  });

  it('fails before the network call when the token is missing', async () => {
    vi.stubEnv('GITHUB_ISSUES_TOKEN', '');
    const request = vi.fn<typeof fetch>();

    await expect(createGitHubIssue({ title: 'Issue' }, request)).rejects.toThrow(
      'GITHUB_ISSUES_TOKEN is not configured',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('surfaces a bounded provider error without exposing credentials', async () => {
    vi.stubEnv('GITHUB_ISSUES_TOKEN', 'secret-token');
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Validation Failed', errors: [{ value: 'private content' }] }), {
        status: 422,
        headers: { 'x-github-request-id': 'ABC1:2345' },
      }),
    );

    await expect(createGitHubIssue({ title: 'Issue' }, request)).rejects.toThrow(
      'GitHub issue creation failed with status 422: Validation Failed (GitHub request ABC1:2345)',
    );
    await expect(createGitHubIssue({ title: 'Issue' }, request)).rejects.not.toThrow(/secret-token|private content/);
  });

  it('rejects a malformed success response', async () => {
    vi.stubEnv('GITHUB_ISSUES_TOKEN', 'test-token');
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ number: 91 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(createGitHubIssue({ title: 'Issue' }, request)).rejects.toThrow('invalid response');
  });
});
