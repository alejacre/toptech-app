// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/oauth/server', () => ({
  callInternalQuery: vi.fn(),
  resourceIdentifier: () => 'https://www.toptech.es/api/mcp',
  publicOrigin: () => 'https://www.toptech.es',
}));
vi.mock('@/lib/convex-client', () => ({ getConvexClient: () => ({ mutation: vi.fn() }) }));

import { resolveAuth } from '@/lib/mcp/auth';
import { generateStaticKey, staticKeyStatus } from '@/lib/mcp/static-keys';

/**
 * Static staff MCP keys carry their issue date and stop working
 * 90 days later; a `_PREVIOUS` slot lets an old and a new key overlap during
 * rotation, and keys from before this change stop working after a sunset.
 */
const ISSUED = new Date('2026-10-20T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function at(date: Date | string) {
  vi.setSystemTime(new Date(date));
}

describe('static staff MCP keys', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('generates a high-entropy key stamped with its issue date', () => {
    const key = generateStaticKey(ISSUED);
    expect(key).toMatch(/^ttmcp_20261020_[A-Za-z0-9_-]{43}$/);
    expect(generateStaticKey(ISSUED)).not.toBe(key);
    expect(staticKeyStatus(key, ISSUED)).toMatchObject({
      kind: 'dated',
      usable: true,
      expiresAt: '2027-01-18T00:00:00.000Z',
    });
  });

  it('grants the role while the key is younger than 90 days and refuses it afterwards', async () => {
    const key = generateStaticKey(ISSUED);
    vi.stubEnv('MCP_SUPPORT_API_KEY', key);

    at(new Date(ISSUED.getTime() + 89 * DAY));
    expect([...((await resolveAuth(key))?.scopes ?? [])]).toEqual(['support']);

    at(new Date(ISSUED.getTime() + 91 * DAY));
    await expect(resolveAuth(key)).resolves.toBeNull();
  });

  it('refuses a key dated in the future (a hand-edited date cannot extend its life)', async () => {
    at(ISSUED);
    const key = generateStaticKey(new Date(ISSUED.getTime() + 30 * DAY));
    vi.stubEnv('MCP_API_KEY', key);
    await expect(resolveAuth(key)).resolves.toBeNull();
  });

  it('accepts both the current and the previous key during a rotation, and nothing else', async () => {
    at(ISSUED);
    const oldKey = generateStaticKey(new Date(ISSUED.getTime() - 80 * DAY));
    const newKey = generateStaticKey(ISSUED);
    vi.stubEnv('MCP_API_KEY', newKey);
    vi.stubEnv('MCP_API_KEY_PREVIOUS', oldKey);

    expect([...((await resolveAuth(newKey))?.scopes ?? [])]).toEqual(['admin']);
    expect([...((await resolveAuth(oldKey))?.scopes ?? [])]).toEqual(['admin']);
    await expect(resolveAuth(generateStaticKey(ISSUED))).resolves.toBeNull();
  });

  it('a previous key still expires on its own date', async () => {
    at(ISSUED);
    const staleKey = generateStaticKey(new Date(ISSUED.getTime() - 91 * DAY));
    vi.stubEnv('MCP_API_KEY', generateStaticKey(ISSUED));
    vi.stubEnv('MCP_API_KEY_PREVIOUS', staleKey);
    await expect(resolveAuth(staleKey)).resolves.toBeNull();
  });

  it('keeps an existing undated key working until the legacy sunset, then refuses it', async () => {
    const legacy = 'legacy-admin-token-0123456789abcdef0123456789abcdef';
    vi.stubEnv('MCP_API_KEY', legacy);

    at('2026-11-30T23:00:00Z');
    expect([...((await resolveAuth(legacy))?.scopes ?? [])]).toEqual(['admin']);

    at('2026-12-01T00:00:01Z');
    await expect(resolveAuth(legacy)).resolves.toBeNull();
  });

  it('reports why a configured key is or is not usable (for the env-info resource)', () => {
    at(ISSUED);
    expect(staticKeyStatus(undefined, ISSUED)).toMatchObject({ kind: 'unset', usable: false });
    expect(staticKeyStatus('legacy-token', ISSUED)).toMatchObject({
      kind: 'legacy',
      usable: true,
      expiresAt: '2026-12-01T00:00:00.000Z',
    });
    expect(staticKeyStatus(generateStaticKey(new Date(ISSUED.getTime() - 100 * DAY)), ISSUED)).toMatchObject({
      kind: 'dated',
      usable: false,
    });
  });
});
