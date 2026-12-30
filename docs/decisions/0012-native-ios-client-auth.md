# ADR 0012: Native iOS client auth

- Status: Proposed
- Date: 2026-10-29
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

A native iOS app (SwiftUI) must use the same accounts, plans and tools as the
web. The web keeps its Convex Auth session in httpOnly cookies that the Next.js
proxy manages; a native app has no such cookie jar and no browser origin.

Verified facts (`@convex-dev/auth` 0.0.95, `convex` 1.48):

- `auth:signIn` is a public Convex action. Called directly it returns
  `{ tokens: { token, refreshToken } }`, `{ started: true }` or, for OAuth,
  `{ redirect, verifier }`. `auth:signOut` ends the session of the calling JWT.
- The JWT is RS256, issuer `CONVEX_SITE_URL`, audience `convex`, one hour.
  Convex verifies it on every call against `convex/auth.config.ts` and answers
  HTTP 401 `{"code":"Unauthenticated"|"InvalidAuthHeader",...}` when it cannot.
- OAuth: the code returns to whatever `callbacks.redirect` allows
  (`redirects.js`); without a callback only SITE_URL values pass. The code is
  bound to the verifier returned by the first `signIn`, and `signIn` with
  `params.code` and a different verifier returns `{ tokens: null }`.
- Google ID tokens from Google Sign-In for iOS carry the iOS OAuth client ID
  as audience, not the web client ID that One Tap checks.
- `withAuth` read only the cookie, and `getModelSelectionForRequest` fetched
  entitlements through the cookie even when `withAuth` had a client.

## Options considered

1. A separate API key or session minted by TOPTECH for the app.
2. A web view that reuses the web cookie session.
3. Native calls to Convex Auth, and the same Convex Auth JWT sent to Next API
   routes as `Authorization: Bearer`.

## Decision

Option 3. Nothing new is minted: Convex Auth stays the only issuer and Convex
the only verifier.

- `withAuth` (`src/lib/api/with-auth.ts`) uses the Bearer token when an
  `Authorization` header is present and the cookie only when it is absent. The
  header must be exactly `Bearer <jwt>`; anything else, a token Convex refuses,
  or a token whose user is gone is a 401 with
  `WWW-Authenticate: Bearer error="invalid_token"`. It never falls back to the
  cookie or to an anonymous call. The cross-origin check, the IP rate limit
  (`withRateLimit`, which runs first) and `withEntitlement` apply unchanged,
  and entitlements and model tier are read as the token's user.
- Browsers cannot attach an `Authorization` header cross-site without a CORS
  preflight, and no `withAuth` route answers one, so the Bearer path adds no
  CSRF surface. Cross-origin POSTs are still refused.
- `convex/lib/authRedirect.ts` is `callbacks.redirect`: the library's SITE_URL
  rule plus the exact string `toptech://auth`. Any other scheme, host, path or
  query is refused.
- Google One Tap also accepts ID tokens whose audience is `AUTH_GOOGLE_IOS_ID`
  when that optional Convex variable is set. Issuer, signature, expiry,
  `email_verified` for a first sign-in and `GOOGLE_ONE_TAP_ENABLED` still apply.

## Consequences

### Benefits

- One account model, one token issuer and one set of server checks for web
  and native. Every `withAuth` route works for the app without a per-route
  change.

### Costs and risks

- A custom scheme is not tied to one app the way a Universal Link is, so the
  callback is accepted only while the product is open: with
  `NEXT_PUBLIC_APP_CLOSED` set, `authRedirect` refuses it.
- A JWT stays valid until it expires (one hour) even after `auth:signOut`;
  sign-out ends the refresh token, so the app must also drop the JWT.
- A mobile carrier NAT can put many users behind one IP bucket of
  `withRateLimit`.
- `withAuth` recognises Convex's rejection by its JSON error codes; a Convex
  upgrade that changes them turns those 401s into 500s (still refused).

## Evidence

- Code: `src/lib/api/with-auth.ts`, `src/lib/server/bearer-auth.ts`,
  `src/lib/server/convex-auth-client.ts`, `src/lib/api/create-ai-job-route.ts`,
  `convex/lib/authRedirect.ts`, `convex/lib/googleOneTap.ts`, `convex/auth.ts`.
- Tests: `tests/unit/lib/api/with-auth.test.ts`,
  `tests/integration/api/native-bearer-auth.test.ts`,
  `tests/unit/convex/auth-native-redirect.test.ts`,
  `tests/unit/convex/google-one-tap.test.ts`.

## Follow-up

- Move the callback to a Universal Link before the app ships.
- Create the iOS OAuth client in Google Cloud and set `AUTH_GOOGLE_IOS_ID` in
  Convex dev and prod.
- LinkedIn and Google redirect OAuth need no provider change: the provider
  still returns to `/api/auth/callback/*`; only the final hop goes to the app.
