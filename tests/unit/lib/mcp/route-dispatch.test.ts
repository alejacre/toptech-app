// @vitest-environment node
/**
 * Drives the real /api/mcp route (dispatch -> resolveAuth -> runWithContext ->
 * mcp-handler -> initServerForRequest) with a static staff token. This is the
 * load-bearing runtime path of the single-server design: the per-request
 * McpServer must be built INSIDE the AsyncLocalStorage context so it registers
 * exactly the principal's scopes. A regression here (ALS not propagating into
 * the SDK's server factory) would register nothing and 401-free clients would
 * see an empty tool list  -  or, worse, a wrong one.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';

import { generateStaticKey } from '@/lib/mcp/static-keys';
import { readJsonRpc } from '../../../helpers/mcp-tool-harness';

// Dated keys minted now, so these tests never depend on the legacy-key sunset.
const ADMIN_TOKEN = generateStaticKey();
const SUPPORT_TOKEN = generateStaticKey();

beforeAll(async () => {
  process.env.MCP_API_KEY = ADMIN_TOKEN;
  process.env.MCP_SUPPORT_API_KEY = SUPPORT_TOKEN;
  // The route pulls in every MCP tool; under coverage and a full parallel run
  // its cold import alone can pass the 10 s test timeout. Load it once here,
  // with its own budget, so each test measures the dispatch, not the import.
  await import('@/app/api/[transport]/route');
}, 60_000);

async function listTools(token: string | undefined): Promise<{ status: number; names: string[] }> {
  const { POST } = await import('@/app/api/[transport]/route');
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const post = (body: unknown, extra: Record<string, string> = {}) =>
    POST(
      new Request('https://www.toptech.es/api/mcp', {
        method: 'POST',
        headers: { ...headers, ...extra },
        body: JSON.stringify(body),
      }),
    );
  const init = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vitest', version: '0' } },
  });
  if (init.status !== 200) return { status: init.status, names: [] };
  const sessionId = init.headers.get('mcp-session-id');
  const session: Record<string, string> = sessionId ? { 'mcp-session-id': sessionId } : {};
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, session);
  const res = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, session);
  const [msg] = await readJsonRpc(res);
  const { tools } = msg.result as { tools: Array<{ name: string }> };
  return { status: res.status, names: tools.map((t) => t.name).sort() };
}

describe('/api/mcp dispatch (single server, per-request scopes)', () => {
  it('401s with RFC 9728 discovery pointers when no token is sent', async () => {
    const { POST } = await import('@/app/api/[transport]/route');
    const res = await POST(new Request('https://www.toptech.es/api/mcp', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
    const challenge = res.headers.get('WWW-Authenticate') ?? '';
    expect(challenge).toContain('resource_metadata="https://www.toptech.es/.well-known/oauth-protected-resource"');
    expect(challenge).toContain('resource="https://www.toptech.es/api/mcp"');
  });

  it('keeps serving the admin key while the tools are closed', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    try {
      expect((await listTools(ADMIN_TOKEN)).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('registers the full admin surface and no user/b2b tools for the static admin token', async () => {
    const { status, names } = await listTools(ADMIN_TOKEN);
    expect(status).toBe(200);
    expect(names).toHaveLength(103);
    expect(names).toContain('users_set_admin');
    expect(names).not.toContain('run_cv_roast');
    expect(names).not.toContain('list_visible_cohorts');
  });

  it('registers only the support allowlist for the static support token', async () => {
    const { status, names } = await listTools(SUPPORT_TOKEN);
    expect(status).toBe(200);
    expect(names).toContain('users_set_blocked');
    expect(names).not.toContain('users_set_admin');
    expect(names).not.toContain('run_cv_roast');
  });
});
