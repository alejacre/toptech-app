// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const callInternalQuery = vi.fn();

vi.mock('@/lib/oauth/server', () => ({
  callInternalQuery: (...args: unknown[]) => callInternalQuery(...args),
  resourceIdentifier: () => 'https://www.toptech.es/api/mcp',
  publicOrigin: () => 'https://www.toptech.es',
}));
vi.mock('@/lib/convex-client', () => ({ getConvexClient: () => ({ mutation: vi.fn() }) }));

import { McpAuthUnavailableError, resolveAuth } from '@/lib/mcp/auth';

describe('resolveAuth with OAuth tokens', () => {
  beforeEach(() => {
    vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    callInternalQuery.mockReset();
  });

  it('never turns an OAuth token into a staff principal, even if Convex returned a staff scope', async () => {
    callInternalQuery.mockResolvedValueOnce({ role: 'admin', scopes: ['user', 'admin', 'b2b'], userId: 'u1' });
    const principal = await resolveAuth('oauth-access-token');
    expect(principal?.userId).toBe('u1');
    expect([...(principal?.scopes ?? [])].sort()).toEqual(['b2b', 'user']);
  });

  it('rejects a grant that is only a staff role', async () => {
    callInternalQuery.mockResolvedValueOnce({ role: 'support', scopes: ['support'], userId: 'u1' });
    await expect(resolveAuth('oauth-access-token')).resolves.toBeNull();
  });

  it('reports an unreachable Convex as unavailable, not as an unknown token', async () => {
    callInternalQuery.mockRejectedValueOnce(new Error('convex unavailable'));
    await expect(resolveAuth('oauth-access-token')).rejects.toBeInstanceOf(McpAuthUnavailableError);
    expect(callInternalQuery).toHaveBeenCalledTimes(1);
  });

  it('returns null for a token Convex does not know', async () => {
    callInternalQuery.mockResolvedValueOnce(null);
    await expect(resolveAuth('oauth-access-token')).resolves.toBeNull();
  });
});
