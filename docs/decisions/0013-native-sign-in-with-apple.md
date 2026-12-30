# ADR 0013: Native Sign in with Apple

- Status: Proposed
- Date: 2026-11-01
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

The native iOS app (ADR 0012) offers Google sign-in, so App Review guideline
4.8 requires an equivalent privacy-focused option: Sign in with Apple. The app
uses AuthenticationServices, which returns an Apple identity token (a JWT)
without any web redirect.

Verified facts:

- Apple identity tokens are RS256 JWTs signed by the keys at
  `https://appleid.apple.com/auth/keys`, issuer `https://appleid.apple.com`,
  audience the app's bundle ID, with `sub`, `iat`, `exp` and, when the app sets
  one, `nonce`. The app passes the SHA-256 hex of a raw nonce to the request,
  so the claim holds the hash and only the app knows the raw value.
- `email` is present when the email scope was granted; it may be a private
  relay address (`@privaterelay.appleid.com`, `is_private_email`). Apple has
  sent `email_verified` both as a boolean and as the string `"true"`. The name
  never appears in the token.
- Convex Auth 0.0.95 creates and reads accounts only under a registered
  provider id (`getProviderOrThrow`).

## Options considered

1. A web Apple OAuth provider through `toptech://auth` (ADR 0012 redirect).
2. A `ConvexCredentials` provider that verifies the identity token, like One
   Tap (ADR 0009), with account rows under its own id `apple-native`.
3. The same provider, with account rows under a provider-neutral `apple` id.

## Decision

Option 3 (`convex/lib/appleNative.ts`), behind `APPLE_SIGN_IN_ENABLED=true`
(Convex env; any other value rejects every Apple sign-in).

- Contract: `signIn('apple-native', { identityToken, nonce })`, `nonce` RAW,
  plus optional `givenName`, `familyName` and `authorizationCode`.
- Names: Apple sends `givenName` and `familyName` only on the first
  authorization. Each part is trimmed and capped at 64 characters; together
  they name a new user, or fill the name of an existing user who has none. A
  name already on the account is never replaced.
- `authorizationCode` is accepted and ignored: nothing stores it. It is the
  input a future revocation needs (exchange it for a refresh token at
  `https://appleid.apple.com/auth/token`, then call `/auth/revoke`).
- Checks: token at most 4096 characters, raw nonce at most 512, header RS256
  with a `kid` before any request to Apple, signature against Apple's JWKS
  (cached in memory for 10 minutes; an unknown `kid` refetches at most once a
  minute; each request aborts after 5 seconds), issuer, audience
  `AUTH_APPLE_IOS_BUNDLE_ID` (fallback `es.toptech.app`), `iat`/`exp`, and
  `nonce` claim equal to SHA-256 hex of the raw nonce.
- Accounts: `provider: 'apple'`, `providerAccountId: sub`. A returning `sub`
  signs in without needing an email. A first sign-in needs an email with
  `email_verified` true; it then links to the user with that exact address or
  creates one through `createOrUpdateAuthUser` and
  `linkOrCreateUserForNewAccount`, as the Google flows do.
- `apple` is registered as an inert credentials provider (`AppleAccounts`,
  `authorize` always null) only so Convex Auth accepts the account rows. A
  future web Apple OAuth provider takes over that id and shares the rows.
- Each Apple identity may open 20 sessions an hour
  (`appleSignIn.consumeAttempt`, keyed by a hash of `sub` on the shared
  `ipRateLimits` table): a captured token and nonce stay valid until the token
  expires. Convex actions see no client IP, so the per-IP helpers do not fit.
- `privaterelay.appleid.com` joins the trusted mail providers in
  `emailValidation.ts`; its random local parts would otherwise fail the
  gibberish check.

## Consequences

### Benefits

- Apple users get one account across the iOS app and a later web flow; a
  verified Apple address joins an existing TOPTECH account.

### Costs and risks

- A relay address never matches an account created with the real address, so
  that person ends up with two accounts unless they share their real email.
- The inert `apple` provider id is reachable through `auth:signIn` and always
  returns `{ tokens: null }`.

## Evidence

- Code: `convex/lib/appleNative.ts`, `convex/appleSignIn.ts`,
  `convex/auth.ts`, `convex/lib/emailValidation.ts`.
- Tests: `tests/unit/convex/apple-native-sign-in.test.ts`,
  `tests/unit/convex/apple-key-cache.test.ts`.

## Follow-up

- Set `APPLE_SIGN_IN_ENABLED` and `AUTH_APPLE_IOS_BUNDLE_ID` in Convex dev,
  then prod, once the App ID has the Sign in with Apple capability.
