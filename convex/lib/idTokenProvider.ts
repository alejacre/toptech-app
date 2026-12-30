import { ConvexCredentials } from '@convex-dev/auth/providers/ConvexCredentials';
import { createAccount, retrieveAccount } from '@convex-dev/auth/server';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose';
import type { ActionCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { emailVerifiedClaim } from './emailVerifiedClaim';

export interface JwksCacheOptions {
  url: string;
  fetch: typeof fetch;
  now: () => number;
  ttlMs: number;
  refetchCooldownMs: number;
  timeoutMs: number;
}

/**
 * A provider's signing keys, kept in memory for `ttlMs`. A token that names a
 * `kid` the cached set lacks (key rotation) refetches, however recent the
 * cached set is, but such refetches happen at most once every
 * `refetchCooldownMs`, so random kids cannot turn every sign-in attempt into
 * a request to the provider. Each request is aborted after `timeoutMs` (the
 * Convex runtime does not guarantee `AbortSignal.timeout`, which `jose`'s
 * remote key set relies on, so a timer aborts it). The cache lives as long as
 * the Convex isolate; a cold start fetches again.
 */
export function createJwksCache(options: JwksCacheOptions) {
  let cached: { keys: JSONWebKeySet; fetchedAt: number } | null = null;

  async function load(): Promise<JSONWebKeySet> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await options.fetch(options.url, { signal: controller.signal });
      if (!response.ok) throw new Error(`JWKS request to ${options.url} failed with status ${response.status}`);
      const keys = (await response.json()) as JSONWebKeySet;
      cached = { keys, fetchedAt: options.now() };
      return keys;
    } finally {
      clearTimeout(timer);
    }
  }

  let lastUnknownKidFetchAt = -Infinity;

  return {
    async keysFor(kid: string): Promise<JSONWebKeySet> {
      if (!cached || options.now() - cached.fetchedAt >= options.ttlMs) return load();
      const known = cached.keys.keys.some((key) => key.kid === kid);
      if (!known && options.now() - lastUnknownKidFetchAt >= options.refetchCooldownMs) {
        lastUnknownKidFetchAt = options.now();
        return load();
      }
      return cached.keys;
    },
  };
}

export type JwksCache = ReturnType<typeof createJwksCache>;

/** The production cache for one provider's key URL: 10 min, refetch at most once a minute, 5 s timeout. */
export function providerJwks(url: string): JwksCache {
  return createJwksCache({
    url,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    ttlMs: 10 * 60 * 1000,
    refetchCooldownMs: 60 * 1000,
    timeoutMs: 5 * 1000,
  });
}

// ID tokens are ~1-2 KB; anything far larger is not one.
const MAX_ID_TOKEN_LENGTH = 4096;

/**
 * The claims of an RS256 ID token whose signature, issuer, audience and expiry
 * all hold, with a non-empty `sub`; null otherwise. The header is checked
 * before any key fetch, so junk sent to the public sign-in action never
 * triggers a request to the provider.
 */
export async function verifyIdToken(
  token: unknown,
  check: { keys: JwksCache; issuer: string | string[]; audience: string | string[]; requiredClaims?: string[] },
): Promise<(JWTPayload & { sub: string }) | null> {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_ID_TOKEN_LENGTH) return null;
  let kid: string;
  try {
    const header = decodeProtectedHeader(token);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    kid = header.kid;
  } catch {
    return null;
  }
  const keySet = createLocalJWKSet(await check.keys.keysFor(kid));
  try {
    const { payload } = await jwtVerify(token, keySet, {
      issuer: check.issuer,
      audience: check.audience,
      algorithms: ['RS256'],
      ...(check.requiredClaims && { requiredClaims: check.requiredClaims }),
    });
    if (typeof payload.sub !== 'string' || payload.sub === '') return null;
    return payload as JWTPayload & { sub: string };
  } catch {
    return null;
  }
}

export interface VerifiedIdentity {
  sub: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  image?: string;
}

/** The identity fields every provider reads the same way from verified claims. */
export function identityFromClaims(
  payload: JWTPayload & { sub: string },
  options?: { stringBooleans?: boolean },
): VerifiedIdentity {
  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: emailVerifiedClaim(payload.email_verified, options),
    name: typeof payload.name === 'string' ? payload.name : undefined,
    image: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}

type Params = Record<string, unknown>;

/**
 * A Convex Auth provider that signs in with a provider-issued ID token sent by
 * the client (Google One Tap, native Sign in with Apple). `verify` turns the
 * params into a verified identity (or null). The session is issued for the
 * `authAccounts` row `accountProvider`/`sub`, shared with that provider's
 * other flows. A returning identity signs in to its account (`onReturning`
 * may update it); a first sign-in needs a verified address, because no OTP
 * step precedes the session and an unverified one could claim an
 * admin-seeded row with no auth account yet.
 */
export function idTokenCredentialsProvider(spec: {
  id: string;
  accountProvider: string;
  enabled: () => boolean;
  verify: (params: Params, ctx: ActionCtx) => Promise<VerifiedIdentity | null>;
  onReturning?: (user: Doc<'users'>, params: Params, ctx: ActionCtx) => Promise<void>;
  newProfile?: (identity: VerifiedIdentity, params: Params) => Record<string, string | boolean>;
}) {
  return ConvexCredentials({
    id: spec.id,
    authorize: async (params, ctx): Promise<{ userId: Id<'users'> } | null> => {
      if (!spec.enabled()) return null;
      const identity = await spec.verify(params, ctx);
      if (!identity) return null;

      const account = { id: identity.sub };
      try {
        const { user } = await retrieveAccount(ctx, { provider: spec.accountProvider, account });
        if (!user) return null;
        await spec.onReturning?.(user, params, ctx);
        return { userId: user._id };
      } catch (error) {
        // Convex Auth reports a missing account by throwing this exact message.
        if (!(error instanceof Error) || error.message !== 'InvalidAccountId') throw error;
      }

      if (!identity.email || !identity.emailVerified) return null;
      const profile = { ...spec.newProfile?.(identity, params), email: identity.email, emailVerified: true };
      const { user } = await createAccount(ctx, { provider: spec.accountProvider, account, profile });
      return user ? { userId: user._id } : null;
    },
  });
}
