// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, exportPKCS8, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Google One Tap goes through the real `auth:signIn` action. The contract that
 * matters: a Google identity (`sub`) maps to exactly one `authAccounts` row
 * under provider `google`, shared with the redirect OAuth flow, and only
 * tokens Google issued for our client ID are accepted.
 */

const CLIENT_ID = 'one-tap-test.apps.googleusercontent.com';
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const KID = 'google-test-key';

let googleKey: CryptoKey;
let foreignKey: CryptoKey;
let googleJwks: { keys: object[] };
let sessionSigningKey: string;

beforeAll(async () => {
  const google = await generateKeyPair('RS256', { extractable: true });
  const foreign = await generateKeyPair('RS256', { extractable: true });
  const session = await generateKeyPair('RS256', { extractable: true });
  googleKey = google.privateKey;
  foreignKey = foreign.privateKey;
  googleJwks = { keys: [{ ...(await exportJWK(google.publicKey)), kid: KID, alg: 'RS256', use: 'sig' }] };
  sessionSigningKey = await exportPKCS8(session.privateKey);
});

beforeEach(() => {
  vi.stubEnv('GOOGLE_ONE_TAP_ENABLED', 'true');
  vi.stubEnv('AUTH_GOOGLE_ID', CLIENT_ID);
  vi.stubEnv('CONVEX_SITE_URL', 'https://one-tap-test.convex.site');
  vi.stubEnv('JWT_PRIVATE_KEY', sessionSigningKey);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== GOOGLE_CERTS_URL) throw new Error(`Unexpected fetch: ${url}`);
      return Response.json(googleJwks);
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

interface TokenOptions {
  claims?: JWTPayload;
  issuer?: string;
  audience?: string;
  expiresAt?: number | string;
  key?: CryptoKey;
}

function googleIdToken({
  claims = {},
  issuer = 'https://accounts.google.com',
  audience = CLIENT_ID,
  expiresAt = '1h',
  key = googleKey,
}: TokenOptions = {}): Promise<string> {
  return new SignJWT({
    sub: 'google-sub-1',
    email: 'ana@gmail.com',
    email_verified: true,
    name: 'Ana',
    picture: 'https://lh3.googleusercontent.com/a/ana',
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

function signInWithOneTap(t: TestConvex, credential: unknown) {
  return t.action(api.auth.signIn, { provider: 'google-one-tap', params: { credential } });
}

function authState(t: TestConvex) {
  return t.run(async (ctx) => ({
    users: await ctx.db.query('users').collect(),
    accounts: await ctx.db.query('authAccounts').collect(),
    sessions: await ctx.db.query('authSessions').collect(),
  }));
}

describe('Google One Tap sign-in', () => {
  it('signs a returning Google user into the account the redirect flow created', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', {
        email: 'ana@gmail.com',
        normalizedEmail: 'ana@gmail.com',
        createdAt: Date.now(),
      });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'google', providerAccountId: 'google-sub-1' });
      return id;
    });

    const result = await signInWithOneTap(t, await googleIdToken());

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
    const { users, accounts, sessions } = await authState(t);
    expect(users).toHaveLength(1);
    expect(accounts).toHaveLength(1);
    expect(sessions.map((s) => s.userId)).toEqual([userId]);
  });

  it('creates one google account on first sign-in and reuses it afterwards', async () => {
    const t = makeConvexTest();

    await signInWithOneTap(t, await googleIdToken({ claims: { sub: 'google-sub-new' } }));
    await signInWithOneTap(t, await googleIdToken({ claims: { sub: 'google-sub-new' } }));

    const { users, accounts, sessions } = await authState(t);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ email: 'ana@gmail.com', name: 'Ana' });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      userId: users[0]._id,
      provider: 'google',
      providerAccountId: 'google-sub-new',
    });
    expect(sessions.map((s) => s.userId)).toEqual([users[0]._id, users[0]._id]);
  });

  it.each([
    [
      'the feature flag is not exactly "true"',
      () => {
        vi.stubEnv('GOOGLE_ONE_TAP_ENABLED', 'TRUE');
        return googleIdToken();
      },
    ],
    ['the audience is another client', () => googleIdToken({ audience: 'other.apps.googleusercontent.com' })],
    ['the issuer is not Google', () => googleIdToken({ issuer: 'https://evil.example.com' })],
    ['the token has expired', () => googleIdToken({ expiresAt: Math.floor(Date.now() / 1000) - 60 })],
    ['the signature is not Google', () => googleIdToken({ key: foreignKey })],
    ['the credential is not a JWT', async () => 'not-a-jwt'],
    ['the credential is missing', async () => undefined],
  ])('rejects the sign-in when %s', async (_label, makeCredential: () => Promise<string | undefined>) => {
    const t = makeConvexTest();

    const result = await signInWithOneTap(t, await makeCredential());

    expect(result).toEqual({ tokens: null });
    const { users, accounts, sessions } = await authState(t);
    expect([users, accounts, sessions]).toEqual([[], [], []]);
  });

  it('links a verified Google email to the existing password user', async () => {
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

    await signInWithOneTap(t, await googleIdToken({ claims: { sub: 'google-sub-2', email: 'ana@example.com' } }));

    const { users, accounts, sessions } = await authState(t);
    expect(users.map((u) => u._id)).toEqual([existingId]);
    expect(accounts.find((a) => a.provider === 'google')).toMatchObject({
      userId: existingId,
      providerAccountId: 'google-sub-2',
    });
    expect(sessions.map((s) => s.userId)).toEqual([existingId]);
  });

  // No OTP step stands between a One Tap sign-in and its session, so an
  // unverified address must never link to, claim, or create a user.
  it.each([
    ['nobody uses the address yet', { seeded: false, authAccount: false }],
    ['an admin-seeded user has no auth account yet', { seeded: true, authAccount: false }],
    ['a live user already signs in with a password', { seeded: true, authAccount: true }],
  ])('rejects an unverified Google email when %s', async (_label, { seeded, authAccount }) => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      if (!seeded) return;
      const id = await ctx.db.insert('users', {
        email: 'ana@example.com',
        normalizedEmail: 'ana@example.com',
        isAdmin: true,
        createdAt: Date.now(),
      });
      if (authAccount) {
        await ctx.db.insert('authAccounts', { userId: id, provider: 'password', providerAccountId: 'ana@example.com' });
      }
    });
    const before = await authState(t);

    const result = await signInWithOneTap(
      t,
      await googleIdToken({ claims: { sub: 'google-sub-2', email: 'ana@example.com', email_verified: false } }),
    );

    expect(result).toEqual({ tokens: null });
    expect(await authState(t)).toEqual(before);
  });
});

describe('Google One Tap token claims', () => {
  it('refuses a token without an expiry, even when signed by Google', async () => {
    const t = makeConvexTest();
    const before = await authState(t);
    const credential = await new SignJWT({ sub: 'google-sub-1', email: 'ana@gmail.com', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: KID })
      .setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .sign(googleKey);

    const result = await signInWithOneTap(t, credential).catch((error: unknown) => error);

    expect(result).not.toMatchObject({ tokens: expect.anything() });
    expect(await authState(t)).toEqual(before);
  });
});

describe('native Google Sign-In (iOS client ID)', () => {
  const IOS_CLIENT_ID = 'ios-test.apps.googleusercontent.com';

  it('signs in with an ID token issued for AUTH_GOOGLE_IOS_ID into the same Google account', async () => {
    vi.stubEnv('AUTH_GOOGLE_IOS_ID', IOS_CLIENT_ID);
    const t = makeConvexTest();

    await signInWithOneTap(t, await googleIdToken({ claims: { sub: 'google-sub-ios' } }));
    const result = await signInWithOneTap(
      t,
      await googleIdToken({ claims: { sub: 'google-sub-ios' }, audience: IOS_CLIENT_ID }),
    );

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
    const { users, accounts, sessions } = await authState(t);
    expect(users).toHaveLength(1);
    expect(accounts).toEqual([expect.objectContaining({ provider: 'google', providerAccountId: 'google-sub-ios' })]);
    expect(sessions).toHaveLength(2);
  });

  it('rejects an iOS-audience token while AUTH_GOOGLE_IOS_ID is unset', async () => {
    const t = makeConvexTest();

    const result = await signInWithOneTap(t, await googleIdToken({ audience: IOS_CLIENT_ID }));

    expect(result).toEqual({ tokens: null });
  });

  it.each([
    ['the issuer is not Google', { issuer: 'https://evil.example.com' }],
    ['the token has expired', { expiresAt: Math.floor(Date.now() / 1000) - 60 }],
    ['the signature is not Google', { key: undefined as CryptoKey | undefined, foreign: true }],
    ['the address is not verified', { claims: { email_verified: false } }],
    ['the audience is another iOS app', { audience: 'other-ios.apps.googleusercontent.com' }],
  ])('keeps every other check for iOS tokens: rejects when %s', async (_label, options) => {
    vi.stubEnv('AUTH_GOOGLE_IOS_ID', IOS_CLIENT_ID);
    const t = makeConvexTest();
    const { foreign, ...tokenOptions } = options as TokenOptions & { foreign?: boolean };

    const result = await signInWithOneTap(
      t,
      await googleIdToken({ audience: IOS_CLIENT_ID, ...tokenOptions, ...(foreign && { key: foreignKey }) }),
    );

    expect(result).toEqual({ tokens: null });
    const { users, accounts, sessions } = await authState(t);
    expect([users, accounts, sessions]).toEqual([[], [], []]);
  });
});
