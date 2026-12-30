// The MCP scope vocabulary. Imported by convex/oauth.ts, a client component
// and the .well-known routes: no imports, so Convex can bundle it (no `@/`
// aliases) and the browser gets no server code.

/**
 * Staff MCP roles. A staff role sees/uses only the admin tools, resources, and
 * prompts in its allowlist (roles.ts). `admin` is unrestricted within the admin surface.
 */
export const ROLES = ['admin', 'marketing', 'support', 'finance'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Every scope the single MCP server understands. A request principal carries a
 * SET of scopes, derived server-side from the credential, and the server
 * registers the union of the tools those scopes unlock:
 *   - `user`: the token's own career tools (any signed-in account).
 *   - `b2b`: read-only cohort/progress tools (active coordinator or org admin).
 *   - a staff role: the admin surface, scoped by that role's allowlist.
 * Static env tokens carry exactly one staff scope and no userId, so they never
 * unlock `user` or `b2b` tools (those impersonate the token's user).
 */
export const USER_SCOPE = 'user';
export const B2B_SCOPE = 'b2b';
export const SCOPES = [...ROLES, USER_SCOPE, B2B_SCOPE] as const;
export type Scope = (typeof SCOPES)[number];

/** The scopes OAuth can grant (staff roles only come from static tokens). */
export type OAuthScope = typeof USER_SCOPE | typeof B2B_SCOPE;

/** The `oauth` message that tells the consent screen what each grantable scope gives the app. */
export const OAUTH_SCOPE_MESSAGE_KEY: Record<OAuthScope, 'scopeUser' | 'scopeB2b'> = {
  [USER_SCOPE]: 'scopeUser',
  [B2B_SCOPE]: 'scopeB2b',
};

export function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

export function isOAuthScope(value: string): value is OAuthScope {
  // Convex typechecks against ES2021, which has no Object.hasOwn.
  return Object.prototype.hasOwnProperty.call(OAUTH_SCOPE_MESSAGE_KEY, value);
}

function isStaffRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/** The staff role in a scope set, if any (at most one is ever granted). */
export function staffRoleOf(scopes: Iterable<string>): Role | null {
  for (const scope of scopes) if (isStaffRole(scope)) return scope;
  return null;
}

/**
 * The scope written to the audit log as the request's `role`: the staff role
 * when present (it governs the admin tools), otherwise `user`.
 */
export function primaryScope(scopes: Iterable<string>): string {
  return staffRoleOf(scopes) ?? USER_SCOPE;
}
