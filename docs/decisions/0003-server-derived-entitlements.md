# ADR 0003: Derive entitlements on the server

- Status: Accepted
- Documented: 2026-08-11
- Authors: TOPTECH maintainers
- Supersedes: N/A
- Superseded by: N/A

## Context

Plans, limits, and AI model access affect cost and product access. Clients can
modify any payload, so they cannot decide their tier or assert available quota.

Admins, testers, blocked users, per-user overrides, and legacy plans must also
produce consistent results across web and MCP.

## Options considered

1. Resolve access independently in each component.
2. Trust the API route entitlement check.
3. Centralize rules in Convex and enforce them again at write boundaries.

## Decision

`convex/lib/billingHelpers.ts` is the source of truth for plans, usage windows,
limits, and model tiers. API routes query entitlements for early feedback, but
Convex recalculates them when work is created and persisted.

`aiJobs.create` clamps the requested model to the user's actual tier. Blocks
zero every feature limit, and legacy plans map to a current equivalent.

## Consequences

### Benefits

- Changing a client payload cannot bypass access controls.
- Web and MCP use the same rules.
- Billing and model cost have one auditable control point.

### Costs and risks

- Some checks are deliberately repeated between API routes and Convex.
- Adding or changing a feature requires coordinated updates to maps, types,
  limits, and tests.

## Evidence

- `convex/lib/billingHelpers.ts`
- `convex/lib/featureHelpers.ts`
- `convex/billing.ts`
- `src/lib/api/with-entitlement.ts`
- `convex/aiJobs.ts`
- `tests/unit/convex/billingHelpers.test.ts`
- `tests/integration/api/middleware-stack.test.ts` (the entitlement middleware; its unit test was folded in during #307)
