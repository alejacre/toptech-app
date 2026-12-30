# ADR 0011: LinkedIn sign-in behind a server-side launch gate

- Status: Proposed
- Date: 2026-10-29
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

Job seekers already have a LinkedIn identity, so "Continue with LinkedIn" next
to Google lowers sign-up friction. The provider boundary and the account-linking
rules change, so this needs a record.

Verified facts:

- `@auth/core`'s LinkedIn provider is OIDC (`checks: ['state']`). LinkedIn's ID
  token carries `email_verified`, sometimes as the string `"true"`, and Convex
  Auth's default profile mapping drops it.
- Convex Auth calls `createOrUpdateUser` with `type: 'oauth'` for every
  redirect provider and stamps `authAccounts.emailVerified` when the mapped
  profile says the address is verified.
- OAuth issues a session straight after the callback; there is no OTP step.
- The callback drops OAuth errors and redirects to the form's `redirectTo`.

## Options considered

1. Ship LinkedIn with only a frontend flag on the button.
2. Gate LinkedIn on the server too, like One Tap (`GOOGLE_ONE_TAP_ENABLED`).
3. Wait for a LinkedIn partner API with richer profile data.

## Decision

Option 2.

- `convex/lib/linkedinProvider.ts` maps `email_verified` (boolean or `"true"`).
- `isLinkedInAuthEnabled()` is the server gate: `LINKEDIN_AUTH_ENABLED` must be
  the exact string `true` and `AUTH_LINKEDIN_ID` and `AUTH_LINKEDIN_SECRET`
  must exist. While it is off, `convex/auth.ts` does not register the provider
  and `createOrUpdateAuthUser` refuses LinkedIn (`LINKEDIN_AUTH_DISABLED`).
  `NEXT_PUBLIC_LINKEDIN_AUTH_ENABLED` only shows the button.
- A first sign-in with an unverified address is refused for every provider
  except Password, whose session waits for the OTP.
- A verified address links only to the account with that exact address, never
  through a `+tag` alias.
- A linked sign-in only fills a missing name or photo, for every provider; the
  only overwrite is a photo the same provider issued, whose URL expires.
- The signup newsletter opt-in trusts a LinkedIn account through the
  `emailVerified` stamp, like a password account that passed the OTP.

## Consequences

### Benefits

- LinkedIn can be paused on the server without a frontend deploy.
- One linking and profile rule for Google and LinkedIn.

### Costs and risks

- A refused LinkedIn sign-up gets no error message (Convex Auth drops callback
  errors); the visitor can use Google or email.
- Someone whose LinkedIn email is a `+tag` alias of an existing account cannot
  link it and must sign in with that account's own method.
- A name a provider changes later is not copied; the user edits it in the app.

## Evidence

- Code: `convex/lib/linkedinProvider.ts`, `convex/auth.ts`,
  `convex/lib/authUserLink.ts`, `src/lib/auth/linkedin-flag.ts`.
- Tests: `tests/unit/convex/linkedin-provider.test.ts`,
  `tests/unit/components/auth/linkedin-button.test.tsx`.

## Follow-up

- A real LinkedIn round trip on dev before `LINKEDIN_AUTH_ENABLED` is set on prod.
