// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

vi.mock('@/lib/mcp/stripe-client', () => ({ isStripeLiveMode: () => false }));

import { registerResources } from '@/lib/mcp/resources';
import { generateStaticKey } from '@/lib/mcp/static-keys';
import { ROLES, type Role } from '@/lib/mcp/roles';

type ResourceHandler = (uri: URL) => { contents: { text: string }[] };

function envInfo(role: Role = 'admin'): Record<string, unknown> {
  const handlers = new Map<string, ResourceHandler>();
  const stub = {
    registerResource: (name: string, _uri: string, _meta: unknown, handler: ResourceHandler) =>
      handlers.set(name, handler),
  } as unknown as McpServer;
  registerResources(stub, role);
  return JSON.parse(handlers.get('env-info')!(new URL('toptech://env')).contents[0].text);
}

describe('env-info resource: static key expiry', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('shows when each staff key expires without revealing the key', () => {
    const key = generateStaticKey(new Date());
    vi.stubEnv('MCP_API_KEY', key);
    vi.stubEnv('MCP_MARKETING_API_KEY', '');

    const info = envInfo();
    const keys = info.staticKeys as Record<string, Record<string, unknown>>;
    expect(keys.admin).toMatchObject({ kind: 'dated', usable: true });
    expect(keys.marketing).toMatchObject({ kind: 'unset', usable: false });
    expect(JSON.stringify(info)).not.toContain(key);
  });

  it('also shows the outgoing key while a rotation is in progress', () => {
    const previous = generateStaticKey(new Date(Date.now() - 80 * 24 * 60 * 60 * 1000));
    vi.stubEnv('MCP_API_KEY', generateStaticKey(new Date()));
    vi.stubEnv('MCP_API_KEY_PREVIOUS', previous);

    const keys = envInfo().staticKeys as Record<string, Record<string, unknown>>;
    expect(keys.admin).toMatchObject({ kind: 'dated', usable: true, previous: { kind: 'dated', usable: true } });
  });

  it('shows staff key expiries to the admin role only', () => {
    vi.stubEnv('MCP_API_KEY', generateStaticKey(new Date()));
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      const info = envInfo(role);
      expect(info).not.toHaveProperty('staticKeys');
      expect(info).toHaveProperty('stripeMode');
    }
  });
});
