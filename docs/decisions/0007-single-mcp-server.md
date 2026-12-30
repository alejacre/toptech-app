# ADR 0007: One MCP server with server-derived scopes

- Status: Accepted
- Date: 2026-09-07
- Authors: agent + human reviewer
- Supersedes: [ADR 0004](0004-separate-mcp-trust-models.md)
- Superseded by: N/A

## Context

ADR 0004 split the MCP surface into three servers (`/api/mcp`, `/api/me/mcp`,
`/api/b2b/mcp`), each an OAuth resource with its own role, route, and tool
registry. The cost was three protected-resource documents, three auth
resolvers, three rate limiters, and a consent screen that branched on the
requested resource. A person holding several kinds of access (a coordinator who
is also on staff, or any staff member who also has a CV) needed several
connectors.

A survey of shipped remote MCP servers (GitHub, Stripe, Atlassian) and of the
authorization guidance from identity vendors (Descope, Stytch) shows the common
pattern is one server per product that filters the visible tool list by the
authenticated principal's scopes. The MCP specification supports this directly:
`tools/list` is per session and one server is one RFC 8707 resource.

## Options considered

1. Keep three servers (ADR 0004).
2. One server; resolve every credential to a set of scopes and register the
   union of tools those scopes unlock, per request.
3. One server that registers every tool and checks authorization inside each
   handler.

## Decision

Option 2. `/api/mcp` is the only MCP route and OAuth resource.

- **Scopes** are `user` (every signed-in account), `b2b` (active
  `coordinator`/`org_admin` membership), and one staff role (`admin`,
  `marketing`, `support`, `finance`). A principal holds the union of what it
  qualifies for. Since the amendment below, OAuth grants only `user` and
  `b2b`; a staff role comes only from a static per-role token (`isAdmin` and
  `mcpRole` grant no MCP access).
- **Derivation is server-side only.** `deriveOAuthScopes` in `convex/oauth.ts`
  reads the live account at consent, verification, and refresh; the client's
  `scope` and `resource` parameters are never consulted. The persisted grant
  records the granted scopes.
- **Static env tokens** resolve to exactly one staff scope and no user, so they
  never unlock `user` or `b2b` tools (which impersonate the token's user).
- **Registration, not per-handler checks.** `initServerForScopes` registers only
  the granted groups; the staff group still passes through the role allowlist
  Proxy. A tool that is not registered cannot be listed or invoked, so the
  authorization boundary stays at registration time and Convex functions remain
  the final gate.
- **Rate limit** applies per user to OAuth principals (120/h).
- **Consent** lists the exact scopes being granted instead of a single role.

## Consequences

### Benefits

- One connector per person; one metadata document; one auth path to audit.
- Tool visibility follows the account automatically when access changes.
- Fewer duplicated routes, tests, and docs.

### Costs and risks

- The admin and end-user surfaces now share one resource identifier, so RFC 8707
  audience binding no longer separates them; the scope set carried by the
  principal does. `tests/unit/lib/mcp/roles.test.ts` pins that a staff-only
  grant registers no user or b2b tools, that `user` registers no admin tools,
  and that names never collide across groups.
- A staff member connecting over OAuth gets only their own `user` (and `b2b`)
  tools and is rate limited like any user; the admin surface needs a static
  per-role token (see the amendment). A principal holding both a staff scope and
  `user` therefore cannot arise from one credential.
- Existing connectors pointed at `/api/me/mcp` or `/api/b2b/mcp` must be
  re-added at `/api/mcp`. Existing tokens keep working because scopes are
  re-derived live from the account, not read from the stored role.

## Evidence

- `src/app/api/[transport]/route.ts`
- `src/lib/mcp/auth.ts`
- `src/lib/mcp/scopes.ts`, `src/lib/mcp/roles.ts`
- `src/lib/mcp/server.ts`
- `convex/oauth.ts`
- `src/components/oauth/consent-view.tsx`
- `tests/unit/lib/mcp/roles.test.ts`
- `tests/unit/lib/mcp/auth-rate-limit.test.ts`
- `tests/unit/convex/b2b-mcp.test.ts`

## Amendment (2026-10-09): no staff scopes over OAuth

OAuth grants `user` and `b2b` only; staff scopes come exclusively from the
static per-role tokens, which keeps the admin surface in the separate trust
model of ADR 0004. Redirect URIs are limited to https on a public host or loopback http,
the consent screen shows the redirect host with an unverified-app warning, a
grant's scopes are capped at what was approved, and unused registrations expire
after 7 days. Scopes: `src/lib/mcp/roles.ts`.
