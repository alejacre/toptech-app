// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { checkRedirectUri, sanitizeClientName, validateRedirectUris } from '../../../convex/lib/oauthRedirect';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;
const DAY_MS = 24 * 60 * 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe('redirect URI policy', () => {
  it('classifies known connectors, loopback native clients and other https hosts', () => {
    expect(checkRedirectUri('https://claude.ai/api/mcp/auth_callback')).toMatchObject({ ok: true, kind: 'known' });
    expect(checkRedirectUri('https://chatgpt.com/connector/oauth/abc')).toMatchObject({ ok: true, kind: 'known' });
    expect(checkRedirectUri('http://127.0.0.1:53682/callback')).toMatchObject({ ok: true, kind: 'loopback' });
    expect(checkRedirectUri('http://[::1]:8080/cb')).toMatchObject({ ok: true, kind: 'loopback', host: '[::1]' });
    expect(checkRedirectUri('https://evil.example/cb')).toMatchObject({
      ok: true,
      kind: 'unverified',
      host: 'evil.example',
    });
  });

  it('rejects everything else', () => {
    for (const uri of [
      'http://evil.example/cb',
      'ftp://x.example/cb',
      'cursor://anysphere/cb',
      'https://user:pw@claude.ai/cb',
      'https://claude.ai/cb#frag',
      'https://localhost/cb',
      'https://intranet/cb',
      'not a url',
      `https://x.example/${'a'.repeat(600)}`,
    ]) {
      expect(checkRedirectUri(uri).ok, uri).toBe(false);
    }
    expect(validateRedirectUris([])).toMatch(/required/);
    expect(validateRedirectUris(Array.from({ length: 11 }, (_, i) => `https://x.example/${i}`))).toMatch(/At most/);
  });

  it('sanitizes self-declared client names', () => {
    expect(sanitizeClientName('  Claude\u202e\u0000 ')).toBe('Claude');
    expect(sanitizeClientName('x'.repeat(200))).toHaveLength(80);
    expect(sanitizeClientName(42)).toBeUndefined();
    expect(sanitizeClientName('   ')).toBeUndefined();
  });
});

async function seedRequest(t: T, redirectUri: string, clientId = 'client-1') {
  await t.run(async (ctx) => {
    await ctx.db.insert('oauthClients', {
      clientId,
      clientName: 'Claude',
      redirectUris: [redirectUri],
      tokenEndpointAuthMethod: 'none',
      createdAt: Date.now(),
    });
    await ctx.db.insert('oauthAuthRequests', {
      requestId: `req-${clientId}`,
      clientId,
      redirectUri,
      codeChallenge: 'challenge',
      codeChallengeMethod: 'S256',
      expiresAt: Date.now() + 60_000,
    });
  });
  return `req-${clientId}`;
}

async function seedAdmin(t: T): Promise<Id<'users'>> {
  return t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true, mcpRole: 'support' }));
}

describe('OAuth never grants staff roles', () => {
  it('an admin approving any client gets only the user scope', async () => {
    const t = makeConvexTest();
    const adminId = await seedAdmin(t);
    const requestId = await seedRequest(t, 'https://evil.example/cb');
    const asAdmin = t.withIdentity({ subject: adminId as string });

    await expect(asAdmin.query(api.oauth.getAuthRequestPublic, { requestId })).resolves.toMatchObject({
      clientName: 'Claude',
      redirectHost: 'evil.example',
      redirectKind: 'unverified',
      role: 'user',
      scopes: ['user'],
    });
    await expect(asAdmin.mutation(api.oauth.mintAuthCode, { requestId, codeHash: 'code-hash' })).resolves.toMatchObject(
      {
        role: 'user',
        scopes: ['user'],
      },
    );
    const code = await t.run((ctx) =>
      ctx.db
        .query('oauthAuthCodes')
        .withIndex('by_codeHash', (q) => q.eq('codeHash', 'code-hash'))
        .first(),
    );
    expect(code).toMatchObject({ role: 'user', scope: 'user' });
  });

  it('marks a known connector redirect as such on the consent screen', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    const requestId = await seedRequest(t, 'https://claude.ai/api/mcp/auth_callback');
    await expect(
      t.withIdentity({ subject: userId as string }).query(api.oauth.getAuthRequestPublic, { requestId }),
    ).resolves.toMatchObject({ redirectHost: 'claude.ai', redirectKind: 'known' });
  });

  it('strips admin from tokens minted before the change and never adds unapproved scopes', async () => {
    const t = makeConvexTest();
    const adminId = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (const [hash, scope] of [
        ['legacy-admin', 'user admin'],
        ['user-only', 'user'],
      ] as const) {
        await ctx.db.insert('oauthTokens', {
          accessTokenHash: hash,
          refreshTokenHash: `refresh-${hash}`,
          clientId: 'client-1',
          userId: adminId,
          role: 'admin',
          scope,
          accessExpiresAt: Date.now() + 60_000,
          refreshExpiresAt: Date.now() + 60_000,
          revoked: false,
          createdAt: Date.now(),
        });
      }
    });

    await expect(t.query(internal.oauth.verifyAccessToken, { accessTokenHash: 'legacy-admin' })).resolves.toEqual({
      role: 'user',
      scopes: ['user'],
      userId: adminId,
    });
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, {
        refreshTokenHash: 'refresh-legacy-admin',
        clientId: 'client-1',
      }),
    ).resolves.toMatchObject({ role: 'user', scope: 'user' });
  });
});

describe('dynamic client registration lifecycle', () => {
  const register = (t: T, clientId: string, redirectUris = ['https://claude.ai/api/mcp/auth_callback']) =>
    t.mutation(internal.oauth.registerClient, {
      clientId,
      redirectUris,
      clientName: 'Claude',
      tokenEndpointAuthMethod: 'none',
    });

  it('rejects non-https, non-loopback redirect URIs in Convex too', async () => {
    const t = makeConvexTest();
    await expect(register(t, 'bad', ['http://evil.example/cb'])).rejects.toThrow(/Invalid redirect_uri/);
    await expect(register(t, 'bad2', ['myapp://cb'])).rejects.toThrow(/Invalid redirect_uri/);
  });

  it('deletes registrations that never exchanged a code and keeps used and older ones', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    await register(t, 'never-used');
    await register(t, 'used');
    await t.run(async (ctx) => {
      // Registered before the sweep existed: no expiry field, never touched.
      await ctx.db.insert('oauthClients', {
        clientId: 'legacy',
        redirectUris: ['http://127.0.0.1/cb'],
        tokenEndpointAuthMethod: 'none',
        createdAt: Date.now(),
      });
      const userId = await ctx.db.insert('users', { email: 'u@example.com' });
      await ctx.db.insert('oauthAuthCodes', {
        codeHash: 'used-code',
        clientId: 'used',
        userId,
        role: 'user',
        codeChallenge: 'c',
        codeChallengeMethod: 'S256',
        redirectUri: 'https://claude.ai/api/mcp/auth_callback',
        scope: 'user',
        used: false,
        expiresAt: Date.now() + 60_000,
      });
    });
    await t.mutation(internal.oauth.consumeAuthCode, { codeHash: 'used-code' });

    vi.advanceTimersByTime(8 * DAY_MS);
    const swept = await t.mutation(internal.oauth.cleanupExpired, {});

    expect(swept.clients).toBe(1);
    const remaining = await t.run((ctx) => ctx.db.query('oauthClients').collect());
    expect(remaining.map((c) => c.clientId).sort()).toEqual(['legacy', 'used']);
  });
});

async function issue(t: T, userId: Id<'users'>, name: string, clientId = 'client-1', rotatedFrom?: string) {
  await t.mutation(internal.oauth.storeTokens, {
    accessTokenHash: `access-${name}`,
    refreshTokenHash: `refresh-${name}`,
    clientId,
    userId,
    role: 'user',
    scope: 'user',
    rotatedFrom,
  });
}
const live = (t: T, name: string) =>
  t.query(internal.oauth.verifyAccessToken, { accessTokenHash: `access-${name}` }).then(Boolean);

describe('refresh token rotation', () => {
  it('replaying a rotated refresh token revokes every live token of that grant', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    await issue(t, userId, 'first');
    await issue(t, userId, 'other-client', 'client-2');

    const rotated = await t.mutation(internal.oauth.consumeRefreshToken, {
      refreshTokenHash: 'refresh-first',
      clientId: 'client-1',
    });
    expect(rotated).toMatchObject({ clientId: 'client-1', userId });
    await issue(t, userId, 'second', 'client-1', 'refresh-first');
    expect(await live(t, 'second')).toBe(true);

    // Later, an attacker (or a confused client) presents the already-rotated token again.
    vi.useFakeTimers();
    vi.advanceTimersByTime(31_000);
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-first', clientId: 'client-1' }),
    ).resolves.toBeNull();
    expect(await live(t, 'second')).toBe(false);
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-second', clientId: 'client-1' }),
    ).resolves.toBeNull();
    // Another client's grant of the same user is a different family.
    expect(await live(t, 'other-client')).toBe(true);
  });

  it('still finds the live token behind hundreds of rotations', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert('oauthTokens', {
          accessTokenHash: `access-old-${i}`,
          refreshTokenHash: `refresh-old-${i}`,
          clientId: 'client-1',
          userId,
          role: 'user',
          scope: 'user',
          accessExpiresAt: Date.now() - 1,
          refreshExpiresAt: Date.now() + DAY_MS,
          revoked: true,
          createdAt: Date.now(),
        });
      }
    });
    await issue(t, userId, 'current');
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-old-3', clientId: 'client-1' }),
    ).resolves.toBeNull();
    expect(await live(t, 'current')).toBe(false);
  });

  it('a retry within 30 s of a rotation is refused without revoking the new token', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    await issue(t, userId, 'first');
    await t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-first', clientId: 'client-1' });
    await issue(t, userId, 'second', 'client-1', 'refresh-first');

    vi.advanceTimersByTime(5_000);
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-first', clientId: 'client-1' }),
    ).resolves.toBeNull();
    expect(await live(t, 'second')).toBe(true);
  });

  it('a refresh token presented by another client is refused without being consumed', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    await issue(t, userId, 'mine');
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-mine', clientId: 'client-2' }),
    ).resolves.toBeNull();
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-mine', clientId: 'client-1' }),
    ).resolves.toMatchObject({ clientId: 'client-1' });
  });
});

describe('token revocation (RFC 7009)', () => {
  async function seedGrants(t: T) {
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    const otherUserId = await t.run((ctx) => ctx.db.insert('users', { email: 'other@example.com' }));
    await issue(t, userId, 'first');
    await issue(t, otherUserId, 'other-user');
    await issue(t, userId, 'other-client', 'client-2');
  }

  it.each(['refresh', 'access'])('revoking by the %s token hash ends that grant only', async (kind) => {
    const t = makeConvexTest();
    await seedGrants(t);

    await expect(t.mutation(internal.oauth.revokeToken, { tokenHash: `${kind}-first` })).resolves.toEqual({
      revoked: true,
    });

    expect(await live(t, 'first')).toBe(false);
    await expect(
      t.mutation(internal.oauth.consumeRefreshToken, { refreshTokenHash: 'refresh-first', clientId: 'client-1' }),
    ).resolves.toBeNull();
    expect(await live(t, 'other-user')).toBe(true);
    expect(await live(t, 'other-client')).toBe(true);
  });

  it('an unknown token hash revokes nothing', async () => {
    const t = makeConvexTest();
    await seedGrants(t);

    await expect(t.mutation(internal.oauth.revokeToken, { tokenHash: 'unknown-hash' })).resolves.toEqual({
      revoked: false,
    });

    for (const name of ['first', 'other-user', 'other-client']) expect(await live(t, name), name).toBe(true);
  });
});

describe('expired authorization requests', () => {
  it('refuses to mint a code once the parked request outlives its 10 minute window', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    await t.mutation(internal.oauth.createAuthRequest, {
      requestId: 'req-late',
      clientId: 'client-1',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      codeChallenge: 'challenge',
      codeChallengeMethod: 'S256',
    });

    vi.advanceTimersByTime(10 * 60 * 1000 + 1_000);

    await expect(
      t
        .withIdentity({ subject: userId as string })
        .mutation(api.oauth.mintAuthCode, { requestId: 'req-late', codeHash: 'late-code' }),
    ).rejects.toThrow('Authorization request expired');
    const codes = await t.run((ctx) => ctx.db.query('oauthAuthCodes').collect());
    expect(codes).toEqual([]);
  });
});

describe('denied authorization requests (RFC 6749 §4.1.2.1)', () => {
  it('consumes the parked request and returns the registered redirect and state', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@example.com' }));
    await t.mutation(internal.oauth.createAuthRequest, {
      requestId: 'req-deny',
      clientId: 'client-1',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      codeChallenge: 'challenge',
      codeChallengeMethod: 'S256',
      state: 'st',
    });
    const asUser = t.withIdentity({ subject: userId as string });

    await expect(asUser.mutation(api.oauth.denyAuthRequest, { requestId: 'req-deny' })).resolves.toEqual({
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      state: 'st',
    });
    // Consumed: it can no longer be approved.
    await expect(
      asUser.mutation(api.oauth.mintAuthCode, { requestId: 'req-deny', codeHash: 'after-deny' }),
    ).rejects.toThrow('Unknown authorization request');
  });

  it('requires a session', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.oauth.denyAuthRequest, { requestId: 'req-x' })).rejects.toThrow('Not authenticated');
  });
});
