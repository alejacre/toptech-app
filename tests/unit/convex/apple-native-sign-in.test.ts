// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, exportPKCS8, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Native Sign in with Apple goes through the real `auth:signIn` action, the
 * way the iOS app calls it: `signIn('apple-native', { identityToken, nonce })`,
 * where `nonce` is the raw nonce and the token's `nonce` claim is its SHA-256
 * hex. An Apple identity (`sub`) maps to exactly one `authAccounts` row under
 * provider `apple`, and only tokens Apple issued for our bundle ID are accepted.
 */

const BUNDLE_ID = 'es.toptech.app.test';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const KID = 'apple-test-key';
const RAW_NONCE = 'raw-nonce-7f3a9c';

let appleKey: CryptoKey;
let foreignKey: CryptoKey;
let appleJwks: { keys: object[] };
let sessionSigningKey: string;

beforeAll(async () => {
  const apple = await generateKeyPair('RS256', { extractable: true });
  const foreign = await generateKeyPair('RS256', { extractable: true });
  const session = await generateKeyPair('RS256', { extractable: true });
  appleKey = apple.privateKey;
  foreignKey = foreign.privateKey;
  appleJwks = { keys: [{ ...(await exportJWK(apple.publicKey)), kid: KID, alg: 'RS256', use: 'sig' }] };
  sessionSigningKey = await exportPKCS8(session.privateKey);
});

beforeEach(() => {
  vi.stubEnv('APPLE_SIGN_IN_ENABLED', 'true');
  vi.stubEnv('AUTH_APPLE_IOS_BUNDLE_ID', BUNDLE_ID);
  vi.stubEnv('CONVEX_SITE_URL', 'https://apple-native-test.convex.site');
  vi.stubEnv('JWT_PRIVATE_KEY', sessionSigningKey);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== APPLE_KEYS_URL) throw new Error(`Unexpected fetch: ${url}`);
      return Response.json(appleJwks);
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

interface TokenOptions {
  claims?: JWTPayload;
  issuer?: string;
  audience?: string;
  expiresAt?: number | string;
  key?: CryptoKey;
}

function appleIdentityToken({
  claims = {},
  issuer = 'https://appleid.apple.com',
  audience = BUNDLE_ID,
  expiresAt = '10m',
  key = appleKey,
}: TokenOptions = {}): Promise<string> {
  return new SignJWT({
    sub: '001234.apple-sub-1.0101',
    email: 'ana@icloud.com',
    // Apple has sent this claim both as a boolean and as the string "true".
    email_verified: 'true',
    nonce: sha256Hex(RAW_NONCE),
    nonce_supported: true,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(key);
}

type TestConvex = ReturnType<typeof makeConvexTest>;

function signInWithApple(
  t: TestConvex,
  identityToken: unknown,
  { nonce, ...extra }: { nonce: unknown } & Record<string, unknown> = { nonce: RAW_NONCE },
) {
  return t.action(api.auth.signIn, { provider: 'apple-native', params: { identityToken, nonce, ...extra } });
}

function authState(t: TestConvex) {
  return t.run(async (ctx) => ({
    users: await ctx.db.query('users').collect(),
    accounts: await ctx.db.query('authAccounts').collect(),
    sessions: await ctx.db.query('authSessions').collect(),
  }));
}

describe('native Sign in with Apple', () => {
  it('creates one apple account on first sign-in and reuses it afterwards', async () => {
    const t = makeConvexTest();

    const first = await signInWithApple(t, await appleIdentityToken());
    // Later Apple tokens may omit the email: the `sub` alone finds the account.
    const second = await signInWithApple(t, await appleIdentityToken({ claims: { email: undefined } }));

    expect(first).toMatchObject({ tokens: { token: expect.any(String) } });
    expect(second).toMatchObject({ tokens: { token: expect.any(String) } });
    const { users, accounts, sessions } = await authState(t);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ email: 'ana@icloud.com' });
    expect(accounts).toEqual([
      expect.objectContaining({
        userId: users[0]._id,
        provider: 'apple',
        providerAccountId: '001234.apple-sub-1.0101',
      }),
    ]);
    expect(sessions.map((s) => s.userId)).toEqual([users[0]._id, users[0]._id]);
  });

  it('accepts email_verified sent as a boolean', async () => {
    const t = makeConvexTest();

    const result = await signInWithApple(t, await appleIdentityToken({ claims: { email_verified: true } }));

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
  });

  it('links a verified Apple email to the existing password user', async () => {
    const t = makeConvexTest();
    const existingId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', {
        email: 'ana@example.com',
        normalizedEmail: 'ana@example.com',
        createdAt: Date.now(),
      });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'password', providerAccountId: 'ana@example.com' });
      return id;
    });

    await signInWithApple(t, await appleIdentityToken({ claims: { email: 'ana@example.com' } }));

    const { users, accounts, sessions } = await authState(t);
    expect(users.map((u) => u._id)).toEqual([existingId]);
    expect(accounts.find((a) => a.provider === 'apple')).toMatchObject({
      userId: existingId,
      providerAccountId: '001234.apple-sub-1.0101',
    });
    expect(sessions.map((s) => s.userId)).toEqual([existingId]);
  });

  it('creates an account for a private relay address (Hide My Email)', async () => {
    const t = makeConvexTest();
    const relay = 'qzxkvbnmwp@privaterelay.appleid.com';

    const result = await signInWithApple(
      t,
      await appleIdentityToken({ claims: { email: relay, is_private_email: 'true' } }),
    );

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
    const { users, accounts } = await authState(t);
    expect(users).toEqual([expect.objectContaining({ email: relay })]);
    expect(accounts).toEqual([expect.objectContaining({ provider: 'apple', userId: users[0]._id })]);
  });

  it('uses es.toptech.app as the audience when AUTH_APPLE_IOS_BUNDLE_ID is unset', async () => {
    vi.stubEnv('AUTH_APPLE_IOS_BUNDLE_ID', '');
    const t = makeConvexTest();

    const accepted = await signInWithApple(t, await appleIdentityToken({ audience: 'es.toptech.app' }));
    const refused = await signInWithApple(t, await appleIdentityToken({ audience: BUNDLE_ID }));

    expect(accepted).toMatchObject({ tokens: { token: expect.any(String) } });
    expect(refused).toEqual({ tokens: null });
  });

  it.each([
    [
      'the feature flag is not exactly "true"',
      () => {
        vi.stubEnv('APPLE_SIGN_IN_ENABLED', 'TRUE');
        return appleIdentityToken();
      },
    ],
    ['the audience is another app', () => appleIdentityToken({ audience: 'com.example.other' })],
    ['the issuer is not Apple', () => appleIdentityToken({ issuer: 'https://evil.example.com' })],
    ['the token has expired', () => appleIdentityToken({ expiresAt: Math.floor(Date.now() / 1000) - 60 })],
    ['the signature is not Apple', () => appleIdentityToken({ key: foreignKey })],
    ['the nonce claim is another nonce', () => appleIdentityToken({ claims: { nonce: sha256Hex('other-nonce') } })],
    ['the nonce claim is the raw nonce, not its hash', () => appleIdentityToken({ claims: { nonce: RAW_NONCE } })],
    ['the token has no nonce claim', () => appleIdentityToken({ claims: { nonce: undefined } })],
    ['the address is not verified', () => appleIdentityToken({ claims: { email_verified: 'false' } })],
    ['a first sign-in has no email', () => appleIdentityToken({ claims: { email: undefined } })],
    ['the token is not a JWT', async () => 'not-a-jwt'],
    ['the token is missing', async () => undefined],
    ['the token is oversized', async () => `${await appleIdentityToken()}${'a'.repeat(8192)}`],
  ])('rejects the sign-in when %s', async (_label, makeToken: () => Promise<string | undefined>) => {
    const t = makeConvexTest();

    const result = await signInWithApple(t, await makeToken());

    expect(result).toEqual({ tokens: null });
    const { users, accounts, sessions } = await authState(t);
    expect([users, accounts, sessions]).toEqual([[], [], []]);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a string', 42],
    ['oversized', 'n'.repeat(1024)],
  ])('rejects the sign-in when the raw nonce is %s', async (_label, nonce) => {
    const t = makeConvexTest();

    const result = await signInWithApple(t, await appleIdentityToken(), { nonce });

    expect(result).toEqual({ tokens: null });
  });

  it('never asks Apple for keys when the token is junk', async () => {
    const t = makeConvexTest();

    await signInWithApple(t, 'not-a-jwt');

    expect(fetch).not.toHaveBeenCalled();
  });

  it('names a new user from the givenName and familyName Apple sends on first authorization', async () => {
    const t = makeConvexTest();

    await signInWithApple(t, await appleIdentityToken(), {
      nonce: RAW_NONCE,
      givenName: '  Ana ',
      familyName: ' García  ',
    });

    const { users } = await authState(t);
    expect(users).toEqual([expect.objectContaining({ name: 'Ana García' })]);
  });

  it('fills a missing name on a later sign-in but never replaces one', async () => {
    const t = makeConvexTest();
    await signInWithApple(t, await appleIdentityToken());
    expect((await authState(t)).users[0].name).toBeUndefined();

    await signInWithApple(t, await appleIdentityToken(), { nonce: RAW_NONCE, givenName: 'Ana' });
    expect((await authState(t)).users[0].name).toBe('Ana');

    await signInWithApple(t, await appleIdentityToken(), {
      nonce: RAW_NONCE,
      givenName: 'Otra',
      familyName: 'Persona',
    });
    expect((await authState(t)).users[0].name).toBe('Ana');
  });

  it('keeps the name of an existing user it links to', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('users', {
        email: 'ana@example.com',
        normalizedEmail: 'ana@example.com',
        name: 'Ana Pérez',
        createdAt: Date.now(),
      });
    });

    await signInWithApple(t, await appleIdentityToken({ claims: { email: 'ana@example.com' } }), {
      nonce: RAW_NONCE,
      givenName: 'Anita',
    });

    expect((await authState(t)).users.map((u) => u.name)).toEqual(['Ana Pérez']);
  });

  it.each([
    ['not strings', { givenName: 42, familyName: ['x'] }, undefined],
    ['blank', { givenName: '   ', familyName: '' }, undefined],
    ['overlong', { givenName: 'A'.repeat(500) }, 'A'.repeat(64)],
  ])('ignores or caps names that are %s', async (_label, names, expected) => {
    const t = makeConvexTest();

    const result = await signInWithApple(t, await appleIdentityToken(), { nonce: RAW_NONCE, ...names });

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
    expect((await authState(t)).users[0].name).toBe(expected);
  });

  it('accepts an authorizationCode without storing it', async () => {
    const t = makeConvexTest();
    const authorizationCode = 'c0de-for-future-revocation';

    const result = await signInWithApple(t, await appleIdentityToken(), { nonce: RAW_NONCE, authorizationCode });

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
    const stored = await t.run(async (ctx) => ({
      users: await ctx.db.query('users').collect(),
      accounts: await ctx.db.query('authAccounts').collect(),
    }));
    expect(JSON.stringify(stored)).not.toContain(authorizationCode);
  });

  // A captured token and nonce stay valid until the token expires; this caps
  // how many sessions one Apple identity can mint meanwhile.
  it('limits sign-ins per Apple identity to 20 an hour', async () => {
    const t = makeConvexTest();
    const token = await appleIdentityToken();

    for (let i = 0; i < 20; i++) {
      expect(await signInWithApple(t, token)).toMatchObject({ tokens: { token: expect.any(String) } });
    }
    expect(await signInWithApple(t, token)).toEqual({ tokens: null });
    // Another identity keeps its own budget.
    expect(
      await signInWithApple(t, await appleIdentityToken({ claims: { sub: 'other-sub', email: 'eva@icloud.com' } })),
    ).toMatchObject({ tokens: { token: expect.any(String) } });
  });

  it('cannot be reached through the account-only `apple` provider id', async () => {
    const t = makeConvexTest();

    const result = await t.action(api.auth.signIn, {
      provider: 'apple',
      params: { identityToken: await appleIdentityToken(), nonce: RAW_NONCE },
    });

    expect(result).toEqual({ tokens: null });
    const { users, accounts, sessions } = await authState(t);
    expect([users, accounts, sessions]).toEqual([[], [], []]);
  });
});
