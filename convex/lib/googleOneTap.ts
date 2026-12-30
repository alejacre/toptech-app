import { deploymentEnv } from './deploymentEnv';
import { identityFromClaims, idTokenCredentialsProvider, providerJwks, verifyIdToken } from './idTokenProvider';

/**
 * Google One Tap sign-in (Google Identity Services).
 *
 * The browser receives a Google ID token and sends it with
 * `signIn('google-one-tap', { credential })`. The session is issued for the
 * same `authAccounts` row the redirect `google` provider writes
 * (`provider: 'google'`, `providerAccountId: sub`), so a person keeps one
 * Google account whichever flow they use.
 *
 * The native iOS app signs in the same way with the ID token from Google
 * Sign-In for iOS, whose audience is the iOS OAuth client: tokens for
 * `AUTH_GOOGLE_IOS_ID` are accepted too when that variable is set
 * (docs/decisions/0012-native-ios-client-auth.md).
 *
 * Default-off: `GOOGLE_ONE_TAP_ENABLED` must be the exact string `true` in the
 * Convex deployment. Missing or any other value rejects every One Tap sign-in,
 * web and native.
 */
const googleKeys = providerJwks('https://www.googleapis.com/oauth2/v3/certs');
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export const GoogleOneTap = idTokenCredentialsProvider({
  id: 'google-one-tap',
  accountProvider: 'google',
  enabled: () => deploymentEnv.GOOGLE_ONE_TAP_ENABLED === 'true' && Boolean(deploymentEnv.AUTH_GOOGLE_ID),
  verify: async ({ credential }) => {
    const audience = [deploymentEnv.AUTH_GOOGLE_ID, deploymentEnv.AUTH_GOOGLE_IOS_ID].filter(
      (clientId): clientId is string => Boolean(clientId),
    );
    const claims = await verifyIdToken(credential, {
      keys: googleKeys,
      issuer: GOOGLE_ISSUERS,
      audience,
      requiredClaims: ['iat', 'exp', 'sub'],
    });
    return claims && identityFromClaims(claims);
  },
  newProfile: ({ name, image }) => ({ ...(name && { name }), ...(image && { image }) }),
});
