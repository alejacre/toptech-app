/**
 * Shared pieces of the MCP tool tests. Type-only imports, so a vi.mock factory
 * can load this file without pulling in a module it is mocking.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import type { Mock } from 'vitest';
import type { McpPrincipalContext } from '@/lib/mcp/principal';

/**
 * A stand-in for convex/_generated/api where every ref is the string
 * '<module>:<function>': a fake client can be asserted by name, and registering
 * unrelated tools never sees undefined. Return it from a vi.mock factory.
 */
export function namedRefsApiModule() {
  const refs = () =>
    new Proxy({}, { get: (_t, mod: string) => new Proxy({}, { get: (_m, fn: string) => `${mod}:${fn}` }) });
  return { api: refs(), internal: refs() };
}

/**
 * An in-memory principal for the user/b2b tools: every Convex call goes to
 * `client`, as the token's user `userId`, under no route budget. Pass it to
 * `registerUserFeatureTools(server, principal)` instead of mocking the request
 * context and the client factory.
 */
export function fakePrincipal(
  client: { query: Mock; mutation: Mock; action?: Mock },
  {
    userId = 'user_123',
    overRouteBudget = async () => false,
  }: Partial<Pick<McpPrincipalContext, 'overRouteBudget'>> & {
    userId?: string;
  } = {},
): McpPrincipalContext {
  return { userId: () => userId, userClient: () => client as never, overRouteBudget };
}

/** Run `register` against a recording stub and return each tool's handler by name. */
export function collectTools<Handler>(register: (server: McpServer) => void): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const stub = { registerTool: (name: string, _config: unknown, handler: Handler) => void handlers.set(name, handler) };
  register(stub as unknown as McpServer);
  return handlers;
}

/** Args of the first `client.mutation` call to `ref`, skipping other calls such as featureEvents:track. */
export function mutationArgs(client: { mutation: Mock }, ref: string): Record<string, unknown> {
  const call = client.mutation.mock.calls.find((c) => c[0] === ref);
  if (!call) throw new Error(`no mutation call to ${ref}`);
  return call[1] as Record<string, unknown>;
}

/** Parse a JSON or SSE-framed Streamable HTTP response body into JSON-RPC messages. */
export async function readJsonRpc(res: Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text();
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    return text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice(5).trim()) as Record<string, unknown>);
  }
  const parsed = JSON.parse(text) as Record<string, unknown> | Array<Record<string, unknown>>;
  return Array.isArray(parsed) ? parsed : [parsed];
}
