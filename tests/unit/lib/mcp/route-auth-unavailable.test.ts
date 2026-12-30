// @vitest-environment node
/**
 * /api/mcp tells "this token is unknown" (401, the client restarts OAuth) apart
 * from "the token could not be checked" (503, the client retries the same grant).
 * Both refuse the request.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const callInternalQuery = vi.fn();
vi.mock('@/lib/oauth/server', () => ({
  callInternalQuery: (...args: unknown[]) => callInternalQuery(...args),
  callInternalMutation: vi.fn(),
  callInternalAction: vi.fn(),
  resourceIdentifier: () => 'https://www.toptech.es/api/mcp',
  publicOrigin: () => 'https://www.toptech.es',
  appUrl: (locale: string, path: string) => `https://www.toptech.es/${locale}${path}`,
}));

const mcpRequest = () =>
  new Request('https://www.toptech.es/api/mcp', {
    method: 'POST',
    headers: { Authorization: 'Bearer oauth-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

// The route loads the whole MCP server: 4 s alone, over 30 s once at load 290. Loaded here, that time is not the test's.
beforeAll(async () => {
  await import('@/app/api/[transport]/route');
}, 120_000);

beforeEach(() => {
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  callInternalQuery.mockReset();
});

describe('/api/mcp authentication failures', () => {
  it('answers 503 with Retry-After when Convex cannot verify the token', async () => {
    callInternalQuery.mockRejectedValue(new Error('fetch failed'));
    const { POST } = await import('@/app/api/[transport]/route');
    const res = await POST(mcpRequest());
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('5');
    expect(res.headers.get('WWW-Authenticate')).toBeNull();
  });

  it('answers 401 with the OAuth discovery header for an unknown token', async () => {
    callInternalQuery.mockResolvedValue(null);
    const { POST } = await import('@/app/api/[transport]/route');
    const res = await POST(mcpRequest());
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata=');
  });
});
