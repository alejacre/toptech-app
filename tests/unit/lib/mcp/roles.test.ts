// @vitest-environment node
/**
 * Guards the MCP role/permission surface (src/lib/mcp/roles.ts).
 *
 * The per-role allowlists are Sets of capability NAMES with no compile-time link
 * to the actual registerTool/registerResource/registerPrompt calls, so a rename
 * or a typo would silently drop a capability from a role (or, worse, an entry
 * that no longer matches anything hides a mistake). These tests fail loudly on
 * that drift by registering every capability against a recording stub and
 * cross-checking the allowlists against the real registered names.
 *
 * The single MCP server registers the UNION of what a principal's scopes unlock
 * (src/lib/mcp/server.ts), so the scope tests below pin the three groups apart:
 * a staff-only grant never exposes user/b2b tools, `user` never exposes admin or
 * b2b tools, and names never collide across groups.
 *
 * The recording stub captures names without a Convex/Stripe runtime: register*()
 * only stores (name, config, handler); the handler (which would call Convex) is
 * never invoked here.
 */
import { describe, it, expect } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';
import { initServerForScopes } from '@/lib/mcp/server';
import { ROLES, SCOPES, isAllowed, allowlistFor, primaryScope, staffRoleOf, type Scope } from '@/lib/mcp/roles';
import { ADMIN_MCP_ONLY_TOOLS, ADMIN_UI_PARITY, ADMIN_UI_PARITY_TOOL_NAMES } from '@/lib/mcp/admin-parity';

/** Collect every capability name registered for a scope set via a recording stub. */
function registeredNamesFor(...scopes: Scope[]): Set<string> {
  const names = new Set<string>();
  const record =
    (fn: (name: string, ...rest: unknown[]) => void) =>
    (name: string, ...rest: unknown[]) => {
      names.add(name);
      return fn(name, ...rest);
    };
  const noop = () => undefined;
  const stub = {
    registerTool: record(noop),
    registerResource: record(noop),
    registerPrompt: record(noop),
  } as unknown as McpServer;

  initServerForScopes(scopes)(stub);
  return names;
}

// The admin scope registers the full admin universe of capabilities (no scoping).
const ALL_CAPABILITIES = registeredNamesFor('admin');
const USER_CAPABILITIES = registeredNamesFor('user');
const B2B_CAPABILITIES = registeredNamesFor('b2b');
const NEW_ADMIN_ONLY_TOOLS = [
  'stats_feedback',
  'stats_newsletter_editions',
  'users_list_admins',
  'users_progress_report',
  'newsletter_update_subscribers',
  'newsletter_get_next_edition_number',
  'newsletter_create_edition',
  'newsletter_update_edition',
  'newsletter_delete_edition',
  'resources_get_upload_url',
  'resources_create',
  'resources_replace_file',
  'resources_delete',
  'resources_set_downloads',
  'feedback_delete',
  'errors_delete',
  'staff_list',
  'staff_create',
  'staff_update',
  'staff_delete',
  'staff_reorder',
  'settings_set_many',
  'settings_reset',
  'asr_eval_results',
  'asr_eval_run',
  'github_create_issue',
  'diagnostic_funnel',
  'newsletter_preview_audience',
  'diagnostic_leads_list',
  'diagnostic_leads_update',
  'diagnostic_leads_delete',
  'stats_pending_work',
  'withdrawals_list_for_user',
  'withdrawals_reject',
  'newsletter_create_plain_edition',
  'newsletter_update_plain_edition',
  'newsletter_preview_edition',
  'newsletter_preview_campaign_audience',
  'newsletter_send_test_to',
  'newsletter_edition_stats',
  'newsletter_get_diagnostic_follow_up',
  'newsletter_set_diagnostic_follow_up',
  'newsletter_lift_suppression',
  'newsletter_abandon_arm',
  'newsletter_mark_campaign_inactive',
  'newsletter_unmark_campaign_inactive',
] as const;

/**
 * Admin-only on purpose (src/lib/mcp/roles.ts): a static support, finance or
 * marketing key holding any of these could mint admins or grant MCP roles,
 * rewrite runtime config (rate limits, sessions), read eng/ops stats, create
 * tenants, or read the audit trail of other staff.
 */
const PRIVILEGED_ADMIN_ONLY = [
  'users_set_admin',
  'users_set_mcp_role',
  'settings_get_all',
  'settings_set',
  'stats_asr',
  'stats_errors',
  'organizations_create',
  'audit_list',
] as const;

describe('MCP capability universe', () => {
  it('registers the full expected set for admin', () => {
    // 103 tools + 2 resources + 3 prompts = 108. Update alongside intentional changes.
    expect(ALL_CAPABILITIES.size).toBe(108);
  });

  it('registers the expected user and b2b tool sets', () => {
    // Update alongside intentional changes.
    expect(USER_CAPABILITIES.size).toBe(86);
    expect(B2B_CAPABILITIES.size).toBe(3);
  });

  it('never reuses a capability name across the admin, user, and b2b groups', () => {
    // The unified server registers the union for multi-scope principals; a name
    // collision would make one group's handler shadow another's.
    const all = [...ALL_CAPABILITIES, ...USER_CAPABILITIES, ...B2B_CAPABILITIES];
    expect(new Set(all).size).toBe(all.length);
  });

  it('registers every capability in the admin UI parity contract', () => {
    const missing = [...ADMIN_UI_PARITY_TOOL_NAMES].filter((name) => !ALL_CAPABILITIES.has(name));
    expect(missing).toEqual([]);
  });

  it('registers the MCP-only settings tools, outside the UI parity contract', () => {
    for (const name of ADMIN_MCP_ONLY_TOOLS) {
      expect(ALL_CAPABILITIES.has(name)).toBe(true);
      expect(ADMIN_UI_PARITY_TOOL_NAMES.has(name)).toBe(false);
    }
  });

  it('does not duplicate a route/capability pair in the parity contract', () => {
    const keys = ADMIN_UI_PARITY.map(({ route, capability }) => `${route}:${capability}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('covers every operational admin route', () => {
    const expectedRoutes = new Set([
      '/admin',
      '/admin/users',
      '/admin/newsletter',
      '/admin/newsletter/editor',
      '/admin/newsletter/editor/[id]',
      '/admin/resources',
      '/admin/reports',
      '/admin/reports/errors',
      '/admin/enterprise',
      '/admin/leads',
      '/admin/organizations',
      '/admin/staff',
      '/admin/licenses',
    ]);
    expect(new Set(ADMIN_UI_PARITY.map(({ route }) => route))).toEqual(expectedRoutes);
  });
});

describe('role allowlist integrity', () => {
  const nonAdminRoles = ROLES.filter((r) => r !== 'admin');

  it.each(nonAdminRoles)('every %s allowlist entry names a real capability (no typos/dead entries)', (role) => {
    const orphans = allowlistFor(role).filter((name) => !ALL_CAPABILITIES.has(name));
    expect(orphans).toEqual([]);
  });

  it.each(nonAdminRoles)('%s registers exactly the capabilities it allows', (role) => {
    // What the scoped server registers for the role must equal the set of all
    // capabilities the role is allowed  -  proving the Proxy gate and the
    // allowlist agree, and that no allowlist entry references a nonexistent name.
    const registeredForRole = registeredNamesFor(role);
    const allowedUniverse = new Set([...ALL_CAPABILITIES].filter((name) => isAllowed(role, name)));
    expect(new Set(registeredForRole)).toEqual(allowedUniverse);
  });

  it('admin can invoke every capability', () => {
    for (const name of ALL_CAPABILITIES) {
      expect(isAllowed('admin', name)).toBe(true);
    }
  });

  it.each(PRIVILEGED_ADMIN_ONLY)('%s is registered for admin and allowed to no other staff role', (name) => {
    expect(ALL_CAPABILITIES.has(name)).toBe(true);
    for (const role of nonAdminRoles) {
      expect(isAllowed(role, name), `${role} must not get ${name}`).toBe(false);
    }
  });

  it.each(NEW_ADMIN_ONLY_TOOLS)('%s remains admin-only by default', (name) => {
    for (const role of nonAdminRoles) {
      expect(isAllowed(role, name)).toBe(false);
    }
  });
});

describe('scope-based registration (single MCP server)', () => {
  it.each(ROLES)('a staff-only %s grant (static token) registers no user or b2b tools', (role) => {
    const registered = registeredNamesFor(role);
    for (const name of USER_CAPABILITIES) expect(registered.has(name)).toBe(false);
    for (const name of B2B_CAPABILITIES) expect(registered.has(name)).toBe(false);
  });

  it('a plain `user` grant registers only the user tools', () => {
    expect(registeredNamesFor('user')).toEqual(USER_CAPABILITIES);
    for (const name of ALL_CAPABILITIES) expect(USER_CAPABILITIES.has(name)).toBe(false);
    for (const name of B2B_CAPABILITIES) expect(USER_CAPABILITIES.has(name)).toBe(false);
  });

  it('a `user` + `b2b` grant registers exactly the union of both groups', () => {
    expect(registeredNamesFor('user', 'b2b')).toEqual(new Set([...USER_CAPABILITIES, ...B2B_CAPABILITIES]));
  });

  it('a staff member with `user` registers the role allowlist plus the user tools', () => {
    const supportUser = registeredNamesFor('user', 'support');
    const supportOnly = registeredNamesFor('support');
    expect(supportUser).toEqual(new Set([...supportOnly, ...USER_CAPABILITIES]));
    // Still scoped: support does not gain admin-only tools by also being a user.
    expect(supportUser.has('users_set_admin')).toBe(false);
  });

  it('registers nothing for an empty scope set (fail closed)', () => {
    expect(registeredNamesFor().size).toBe(0);
  });

  it('exposes every scope in SCOPES and derives the audit role from the staff role', () => {
    expect([...SCOPES]).toEqual([...ROLES, 'user', 'b2b']);
    expect(staffRoleOf(['user', 'b2b'])).toBeNull();
    expect(staffRoleOf(['user', 'finance'])).toBe('finance');
    expect(primaryScope(['user', 'b2b'])).toBe('user');
    expect(primaryScope(['b2b', 'user', 'admin'])).toBe('admin');
  });
});
