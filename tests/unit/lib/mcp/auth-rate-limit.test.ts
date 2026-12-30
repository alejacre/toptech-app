// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const mutation = vi.fn();

vi.mock('@/lib/convex-client', () => ({
  getConvexClient: () => ({ mutation }),
}));

import { checkUserRateLimit, isRateLimited, resolveAuth } from '@/lib/mcp/auth';

describe('checkUserRateLimit', () => {
  it('fails closed when the backing mutation is unavailable', async () => {
    mutation.mockRejectedValueOnce(new Error('Convex unavailable'));

    await expect(checkUserRateLimit('user_123')).resolves.toBe(false);
  });

  it('keys the bucket by user on the single MCP endpoint', async () => {
    mutation.mockResolvedValueOnce({ allowed: true });

    await expect(checkUserRateLimit('user_123')).resolves.toBe(true);
    expect(mutation).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ ip: 'mcp-user:user_123', endpoint: '/api/mcp' }),
    );
  });
});

describe('isRateLimited', () => {
  it('applies to OAuth principals without a staff role only', () => {
    expect(isRateLimited({ userId: 'u', scopes: new Set(['user']) })).toBe(true);
    expect(isRateLimited({ userId: 'u', scopes: new Set(['user', 'b2b']) })).toBe(true);
    expect(isRateLimited({ userId: 'u', scopes: new Set(['user', 'support']) })).toBe(false);
    // Static staff tokens have no user to key a bucket on.
    expect(isRateLimited({ scopes: new Set(['admin']) })).toBe(false);
  });
});

describe('resolveAuth', () => {
  it('rejects a missing bearer token', async () => {
    await expect(resolveAuth(undefined)).resolves.toBeNull();
  });
});
