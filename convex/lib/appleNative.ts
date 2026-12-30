import { ConvexCredentials } from '@convex-dev/auth/providers/ConvexCredentials';
import { internal } from '../_generated/api';
import {
  createJwksCache,
  identityFromClaims,
  idTokenCredentialsProvider,
  providerJwks,
  verifyIdToken,
  type JwksCacheOptions,
} from './idTokenProvider';
import { deploymentEnv } from './deploymentEnv';
import { sha256Hex } from './hash';

/**
 * Native Sign in with Apple (iOS app, AuthenticationServices).
 *
 * The app creates a random raw nonce, passes its SHA-256 hex to
 * `ASAuthorizationAppleIDRequest.nonce`, and sends Apple's identity token with
 * the RAW nonce: `signIn('apple-native', { identityToken, nonce })`. The token
 * is verified here (Apple JWKS, issuer, bundle ID audience, expiry, nonce) and
 * the session is issued for the `authAccounts` row `provider: 'apple'`,
 * `providerAccountId: sub`, so a future Apple web flow shares the same account
 * (docs/decisions/0013-native-sign-in-with-apple.md).
 *
 * Optional params: `givenName` and `familyName` (Apple sends them only on the
 * first authorization) name a new user or fill a missing name, and
 * `authorizationCode` is accepted and ignored until token revocation exists
 * (ADR 0013). Each Apple identity may open `APPLE_SIGN_INS_PER_HOUR` sessions
 * an hour (`appleSignIn.consumeAttempt`).
 *
 * Default-off: `APPLE_SIGN_IN_ENABLED` must be the exact string `true` in the
 * Convex deployment. Missing or any other value rejects every Apple sign-in.
 */
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_ISSUER = 'https://appleid.apple.com';
const DEFAULT_IOS_BUNDLE_ID = 'es.toptech.app';
// The app's raw nonce is a short random string (32-64 characters).
const MAX_RAW_NONCE_LENGTH = 512;
// Each part of the name Apple shares, after trimming.
const MAX_NAME_PART_LENGTH = 64;

/** Apple's key cache (see createJwksCache); kept as the seam its tests drive. */
export function createAppleKeyCache(options: Omit<JwksCacheOptions, 'url'>) {
  return createJwksCache({ ...options, url: APPLE_KEYS_URL });
}

const appleKeys = providerJwks(APPLE_KEYS_URL);

/** "Given Family" from the optional name parts, trimmed and capped; undefined when there is none. */
export function appleDisplayName(givenName: unknown, familyName: unknown): string | undefined {
  const part = (value: unknown) =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_PART_LENGTH).trim() : '';
  const name = [part(givenName), part(familyName)].filter(Boolean).join(' ');
  return name || undefined;
}

/**
 * The token's `nonce` claim is the SHA-256 hex of the raw nonce the app sends,
 * so a token captured elsewhere cannot be replayed without it.
 */
export const AppleNative = idTokenCredentialsProvider({
  id: 'apple-native',
  accountProvider: 'apple',
  enabled: () => deploymentEnv.APPLE_SIGN_IN_ENABLED === 'true',
  verify: async ({ identityToken, nonce }, ctx) => {
    if (typeof nonce !== 'string' || nonce.length === 0 || nonce.length > MAX_RAW_NONCE_LENGTH) return null;
    const claims = await verifyIdToken(identityToken, {
      keys: appleKeys,
      issuer: APPLE_ISSUER,
      audience: deploymentEnv.AUTH_APPLE_IOS_BUNDLE_ID || DEFAULT_IOS_BUNDLE_ID,
      requiredClaims: ['iat', 'exp', 'sub', 'nonce'],
    });
    if (!claims || typeof claims.nonce !== 'string' || claims.nonce !== (await sha256Hex(nonce))) return null;
    // `authorizationCode` is deliberately ignored: nothing stores it until
    // account deletion revokes Apple tokens (ADR 0013).
    const subHash = await sha256Hex(claims.sub);
    if (!(await ctx.runMutation(internal.appleSignIn.consumeAttempt, { subHash }))) return null;
    // Apple's private relay addresses (Hide My Email) are verified and forward to the inbox.
    const { sub, email, emailVerified } = identityFromClaims(claims, { stringBooleans: true });
    return { sub, email, emailVerified };
  },
  onReturning: async (user, { givenName, familyName }, ctx) => {
    const name = appleDisplayName(givenName, familyName);
    if (name && !user.name) await ctx.runMutation(internal.appleSignIn.fillMissingName, { userId: user._id, name });
  },
  newProfile: (_identity, { givenName, familyName }) => {
    const name = appleDisplayName(givenName, familyName);
    return name ? { name } : ({} as Record<string, string>);
  },
});

/**
 * Holds the `apple` account rows. Convex Auth only creates or reads accounts
 * under a registered provider id, and the rows must not live under
 * `apple-native` so that a later Apple web flow can share them. It never
 * signs anyone in by itself; replace it with the Apple OAuth provider (same
 * id) if the web ever offers Sign in with Apple.
 */
export const AppleAccounts = ConvexCredentials({
  id: 'apple',
  authorize: async () => null,
});
