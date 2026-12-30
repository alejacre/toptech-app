import type { McpServer } from '@modelcontextprotocol/server';
import type { Role } from './scopes';

// The scope vocabulary lives in ./scopes (importable by Convex and the browser);
// this module adds what only the server needs: env vars, allowlists, the Proxy.
export {
  B2B_SCOPE,
  ROLES,
  SCOPES,
  USER_SCOPE,
  isScope,
  primaryScope,
  staffRoleOf,
  type Role,
  type Scope,
} from './scopes';

/** Env var holding each role's bearer token. */
export const ROLE_ENV_VARS: Record<Role, string> = {
  admin: 'MCP_API_KEY',
  marketing: 'MCP_MARKETING_API_KEY',
  support: 'MCP_SUPPORT_API_KEY',
  finance: 'MCP_FINANCE_API_KEY',
};

/** Env var for a role's outgoing key, accepted alongside the current one during a rotation. */
export function previousKeyEnvVar(role: Role): string {
  return `${ROLE_ENV_VARS[role]}_PREVIOUS`;
}

/**
 * Capability names each non-admin role may use. Tool, resource, and prompt names
 * are unique across all three, so a single Set per role is enough. Anything not
 * listed here is admin-only  -  notably users_set_admin (privilege escalation),
 * settings_get_all/settings_set (runtime config: rate limits, login session lengths, hero stats),
 * and stats_asr/stats_errors (eng/ops).
 */
const MARKETING = new Set<string>([
  // growth / marketing stats
  'stats_dashboard',
  'stats_analytics',
  'stats_funnel',
  'stats_coupon_acquisition',
  'stats_acquisition',
  'create_campaign_link',
  'stats_newsletter',
  // UX / traffic
  'clarity_traffic',
  // newsletter
  'newsletter_list_editions',
  'newsletter_send_test',
  // promotions
  'stripe_create_coupon',
  'stripe_create_promotion_code',
  'stripe_list_promotion_codes',
  'stripe_deactivate_promotion_code',
  // newsletter management
  'newsletter_list_subscribers',
  'newsletter_get_edition',
  'newsletter_schedule',
  'newsletter_send_now',
  'newsletter_duplicate_draft',
  // enterprise leads
  'leads_list',
  'leads_update_status',
  // resources management
  'resources_list',
  'resources_toggle_visibility',
  // product analytics
  'posthog_trends',
  // resources + prompts
  'billing-plans',
  'env-info',
  'weekly-report',
  'create-promo',
]);

const SUPPORT = new Set<string>([
  // customer lookup + account actions
  'users_list',
  'users_search',
  'users_find',
  'users_billing_diagnostics',
  'users_set_blocked',
  'users_update_limits',
  'users_set_tester',
  'users_whitelist_email',
  // feedback triage
  'feedback_list',
  'feedback_update_status',
  // error log investigation
  'errors_list',
  'errors_update_status',
  // billing read + customer-facing refunds/cancels
  'stripe_list_charges',
  'stripe_get_subscription',
  'stripe_create_refund',
  'stripe_list_disputes',
  'stripe_list_failed_charges',
  'billing_cancel_with_refund',
  // AI jobs inspection
  'jobs_list',
  // resources + prompts
  'billing-plans',
  'env-info',
  'diagnose-user',
]);

const FINANCE = new Set<string>([
  // billing diagnostics + high-level counts
  'users_billing_diagnostics',
  'users_find',
  'stats_dashboard',
  'stats_coupon_acquisition',
  // enterprise leads (revenue context)
  'leads_list',
  // discounts
  'stripe_create_coupon',
  'stripe_create_promotion_code',
  'stripe_list_promotion_codes',
  'stripe_deactivate_promotion_code',
  // charges / subscriptions / refunds / manual provisioning
  'stripe_create_refund',
  'stripe_list_charges',
  'stripe_get_subscription',
  'stripe_list_disputes',
  'stripe_list_failed_charges',
  'billing_provision_subscription',
  'billing_cancel_with_refund',
  // resources + prompts
  'billing-plans',
  'env-info',
  'diagnose-user',
  'create-promo',
]);

const ROLE_ALLOWLIST: Record<Exclude<Role, 'admin'>, Set<string>> = {
  marketing: MARKETING,
  support: SUPPORT,
  finance: FINANCE,
};

/** Whether a role may register/use the tool, resource, or prompt named `name`. */
export function isAllowed(role: Role, name: string): boolean {
  if (role === 'admin') return true;
  return ROLE_ALLOWLIST[role].has(name);
}

/** The raw allowlisted capability names for a non-admin role (for drift tests). */
export function allowlistFor(role: Exclude<Role, 'admin'>): string[] {
  return [...ROLE_ALLOWLIST[role]];
}

/**
 * Every McpServer registration method whose FIRST argument is the capability
 * name. Includes the modern register* forms and the SDK's deprecated
 * tool/resource/prompt aliases, so scoping stays closed even if a future
 * registration uses a legacy method. Keep in sync if the SDK adds more.
 */
const GATED_REGISTRARS = new Set(['registerTool', 'registerResource', 'registerPrompt', 'tool', 'resource', 'prompt']);

/**
 * Wrap an McpServer so any name-first registration method silently skips a
 * capability the role isn't allowed. Non-admin roles therefore never register
 * (and so never list, expose, or invoke) capabilities outside their allowlist.
 * All other members are bound to the real server so McpServer's private fields
 * resolve correctly.
 */
export function scopedServer(server: McpServer, role: Role): McpServer {
  if (role === 'admin') return server;

  const target = server as unknown as Record<string | symbol, unknown>;

  return new Proxy(server, {
    get(_t, prop, receiver) {
      if (typeof prop === 'string' && GATED_REGISTRARS.has(prop)) {
        const method = target[prop] as (name: string, ...rest: unknown[]) => unknown;
        return (name: string, ...rest: unknown[]) =>
          isAllowed(role, name) ? method.call(server, name, ...rest) : undefined;
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(server) : value;
    },
  }) as McpServer;
}
