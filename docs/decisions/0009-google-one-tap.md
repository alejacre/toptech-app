# ADR 0009: Google One Tap as a default-off sign-in path

- Status: Proposed
- Date: 2026-09-26
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

Visitors who are signed in to Google in their browser can be offered Google
One Tap ("Continue as ..." in the top-right corner on Chromium) from the
landing page, without the redirect OAuth round trip.

Verified facts:

- Convex Auth 0.0.95 has no One Tap or ID-token provider. A `ConvexCredentials`
  provider can verify the ID token itself.
- The redirect `google` provider stores `authAccounts` as `provider: 'google'`,
  `providerAccountId: <ID token sub>`. `retrieveAccount` and `createAccount`
  accept that provider id from a credentials provider. This relies on Convex
  Auth internals, not a documented contract, so
  `tests/unit/convex/google-one-tap.test.ts` pins it.
- On Chrome, One Tap runs through FedCM, and the browser shows the top-level
  domain. Safari and Firefox get Google's ITP popup flow instead.
- Google forbids wildcard JavaScript origins, so per-deployment Vercel preview
  URLs cannot show One Tap.
- Loading GIS contacts `accounts.google.com` and can set the first-party
  `g_state` cookie before any click.

## Options considered

1. Keep only the redirect Google button.
2. A separate `google-one-tap` account namespace, linked to users by email.
3. A `google-one-tap` credentials provider that signs in through the existing
   `google` account row.

## Decision

Option 3 is implemented behind two default-off switches:

- `GOOGLE_ONE_TAP_ENABLED=true` (Convex env). Any other value rejects every One
  Tap sign-in on the server.
- `NEXT_PUBLIC_GOOGLE_ONE_TAP_CLIENT_ID` (Vercel env; must equal the Convex
  `AUTH_GOOGLE_ID`). The prompt renders only when this is set, the visitor
  accepted "preferences" cookies, and nobody is signed in.

The server accepts only RS256 tokens signed by Google's JWKS for issuer
`accounts.google.com` and audience `AUTH_GOOGLE_ID` that have not expired. A
returning Google identity (`sub`) signs in to its existing account. A first
sign-in needs `email_verified: true`, or it is rejected and the visitor falls
back to the login page. Unlike a password sign-up, no OTP step comes before the
session.

Whether and where to activate it (landing only, auth pages, all public pages)
is not decided.

## Consequences

### Benefits

- One `authAccounts` row per Google identity, whichever flow signed the person
  in.
- No behaviour change until both switches are set.

### Costs and risks

- Depends on undocumented Convex Auth behaviour. The test fails if an upgrade
  changes it.
- The Google JWKS is cached per Convex isolate for 10 minutes, with at most one
  refetch a minute for an unknown key id (`convex/lib/idTokenProvider.ts`); a cold
  start fetches again.
- There is no server-issued nonce. Replay needs a stolen, unexpired token for
  our client ID, which already allows sign-in through the same provider.
- Returning One Tap sign-ins do not refresh the profile name or picture. The
  redirect flow does.
- A failed or rejected One Tap sign-in lands on the login page without a
  reason, so a switch misconfiguration looks like "nothing happened".

## Evidence

- Code: `convex/lib/googleOneTap.ts`, `convex/auth.ts`,
  `src/components/auth/google-one-tap.tsx`, `next.config.ts` (CSP).
- Tests: `tests/unit/convex/google-one-tap.test.ts`,
  `tests/unit/components/auth/google-one-tap.test.tsx`,
  `tests/unit/next-config.test.ts`.

## Follow-up

Before activation:

1. Get legal confirmation that the "preferences" category covers GIS. Then
   update that category's description and `/cookies` (`g_state`) in es/en/fr/it.
2. Add `https://toptech.es`, `https://www.toptech.es` and the local dev origins
   to the OAuth client's Authorized JavaScript origins. Confirm the branding
   links (home, privacy, terms) are on authorized domains.
3. Set both switches on dev, test on Chrome desktop, Chrome Android and Safari,
   and then set them on prod.
