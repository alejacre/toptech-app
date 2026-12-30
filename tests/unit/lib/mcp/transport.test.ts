// @vitest-environment node
/**
 * Guards the MCP transport wiring (mcp-handler 2.x on MCP SDK v2).
 *
 * The route handler builds its server through createMcpHandler exactly like
 * this (here with a fixed admin scope set instead of the per-request one). Dependabot's mcp-handler 1.x -> 2.x bump broke the call signature
 * and the registration API (raw-shape inputSchema is now a deprecated overload
 * that the SDK auto-wraps). This test drives the real handler with JSON-RPC over
 * Streamable HTTP so a future SDK change that only shows up at runtime (a tool
 * that fails to register, a handshake regression) fails here, not in production.
 */
import { describe, it, expect } from 'vitest';
import { createMcpHandler } from 'mcp-handler';
import { initServerForScopes } from '@/lib/mcp/server';
import { readJsonRpc } from '../../../helpers/mcp-tool-harness';

const handler = createMcpHandler(initServerForScopes(['admin']), {
  serverInfo: { name: 'toptech', version: 'test' },
  capabilities: { tools: {}, resources: {}, prompts: {} },
});

type JsonRpc = { jsonrpc: '2.0'; id?: number; method: string; params?: unknown };

async function post(body: JsonRpc | JsonRpc[], headers: Record<string, string> = {}): Promise<Response> {
  return handler(
    new Request('https://www.toptech.es/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe('MCP Streamable HTTP transport (mcp-handler 2.x)', () => {
  it('completes the initialize handshake and reports serverInfo', async () => {
    const res = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'vitest', version: '0' },
      },
    });
    expect(res.status).toBe(200);
    const [msg] = await readJsonRpc(res);
    const result = msg.result as { serverInfo: { name: string }; protocolVersion: string };
    expect(result.serverInfo.name).toBe('toptech');
    expect(result.protocolVersion).toBeTruthy();
  });

  it('lists every admin-scope tool with a JSON Schema input, including raw-shape registrations', async () => {
    const init = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vitest', version: '0' } },
    });
    const sessionId = init.headers.get('mcp-session-id');
    const sessionHeaders: Record<string, string> = sessionId ? { 'mcp-session-id': sessionId } : {};
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, sessionHeaders);

    const res = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sessionHeaders);
    expect(res.status).toBe(200);
    const [msg] = await readJsonRpc(res);
    const { tools } = msg.result as {
      tools: Array<{
        name: string;
        inputSchema: { type: string; properties?: Record<string, unknown>; required?: string[] };
      }>;
    };
    // Mirrors roles.test.ts: 103 tools registered for the admin scope alone.
    expect(tools).toHaveLength(103);
    for (const tool of tools) expect(tool.inputSchema.type).toBe('object');
    // A raw-shape registration must be auto-wrapped into an object schema that
    // keeps its fields and required-ness (the SDK v2 deprecated-overload path).
    const setBlocked = tools.find((t) => t.name === 'users_set_blocked');
    expect(Object.keys(setBlocked?.inputSchema.properties ?? {}).sort()).toEqual(['isBlocked', 'reason', 'userId']);
    expect(setBlocked?.inputSchema.required?.sort()).toEqual(['isBlocked', 'userId']);
    // No-arg query tools (registerQueryTool) still advertise an empty object schema.
    const dashboard = tools.find((t) => t.name === 'stats_dashboard');
    expect(dashboard?.inputSchema.properties).toEqual({});
  });

  it('rejects the removed HTTP+SSE transport GET without a session', async () => {
    const res = await handler(
      new Request('https://www.toptech.es/api/sse', { method: 'GET', headers: { accept: 'text/event-stream' } }),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
