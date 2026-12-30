# ADR 0004: Separate MCP trust models

- Status: Superseded
- Documented: 2026-08-11
- Superseded: 2026-09-07
- Authors: TOPTECH maintainers
- Supersedes: N/A
- Superseded by: [ADR 0007](0007-single-mcp-server.md)

## Context

The admin MCP operates across users, billing, marketing, and support. The user
MCP runs career tools and must access only the account that granted OAuth.
Sharing handlers or credentials would increase the impact of an authorization
failure.

## Options considered

1. Use one MCP server with authorization checks inside every tool.
2. Use separate routes, authentication, and capability registries.
3. Expose only the admin MCP.

## Decision

TOPTECH maintains separate MCP servers (two at decision time; see the amendment below for the third):

- `/api/mcp`: static role tokens or staff OAuth, with allowlists for
  `marketing`, `support`, and `finance`; `admin` receives all capabilities.
- `/api/me/mcp`: OAuth-only with the synthetic `user` role. It impersonates the
  token's user, applies a per-user rate limit, and consumes that user's quotas.

Credentials for one server are rejected by the other. Request context carries
the role and user for authorization and auditing.

## Consequences

### Benefits

- Each credential has a smaller privilege surface.
- The visible tool list matches the active role.
- User MCP preserves the web product's ownership and billing rules.

### Costs and risks

- OAuth, metadata, and tests must cover two protected resources.
- Shared capabilities need adapters that do not mix identities.
- `CONVEX_DEPLOY_KEY` remains highly privileged and requires strict controls.

## Evidence

- `src/app/api/[transport]/route.ts`
- src/app/api/me/[transport]/route.ts (removed, see the 2026-10-06 amendment)
- `src/lib/mcp/auth.ts`
- `src/lib/mcp/roles.ts`
- src/lib/mcp/user/server.ts (removed, see the 2026-10-06 amendment)
- `src/lib/mcp/request-context.ts`
- `tests/unit/lib/mcp/roles.test.ts`
- `tests/unit/lib/mcp/user-tools.test.ts`

## Amendment (2026-09-02): B2B MCP

A third server, `/api/b2b/mcp`, was added for organization coordinators and org
admins. It follows the same model: its own route, the synthetic `b2b` OAuth role
derived server-side from an active membership, read-only cohort and progress
tools, and rejection of admin or user credentials. Progress reads go through the
same consent and audit path as the web workspace. See
b2b-multitenancy.md (removed 2026-12-04).

## Amendment (2026-10-06): stale evidence paths

Two Evidence files listed above (the `/api/me` route and the user MCP server
module) no longer exist. They were removed when the
separate servers were merged into one, as decided in
[ADR 0007](0007-single-mcp-server.md), which supersedes this record. The list
is kept as written for history.
