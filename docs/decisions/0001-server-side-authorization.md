# ADR 0001: Authorize inside Convex

- Status: Accepted
- Documented: 2026-08-11
- Authors: TOPTECH maintainers
- Supersedes: N/A
- Superseded by: N/A

## Context

Public Convex functions are callable using the deployment's public URL.
Next.js middleware does not run when a client calls Convex directly.

Relying only on redirects, protected components, or HTTP middleware would allow
data access without passing through those layers.

## Options considered

1. Trust UI and API route protection.
2. Expose public functions and validate inside every handler.
3. Make every function internal and build an HTTP proxy for every operation.

## Decision

Every public `query`, `mutation`, and `action` validates authentication, role,
ownership, and entitlements inside its handler. Functions used only by Convex
are declared with an `internal*` constructor.

Client-provided values such as `userId`, plan, model, price, and role are never
authoritative and are rederived on the server.

## Consequences

### Benefits

- Security does not depend on the entry path.
- Web, MCP, and future clients can share the same rules.
- Internal functions reduce the public surface.

### Costs and risks

- Every new public handler needs negative access tests.
- A missing check remains a vulnerability, so reviews must treat every public
  function as an Internet endpoint.

## Evidence

- `convex/lib/authHelpers.ts`
- `convex/lib/featureHelpers.ts`
- `convex/aiJobs.ts`
- `convex/cvRoasts.ts`
- `tests/unit/convex/authHelpers.test.ts`
- `tests/unit/convex/aiJobs.test.ts`
