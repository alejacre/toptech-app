import type { McpServer } from '@modelcontextprotocol/server';
import { registerStatsTools } from './tools/stats';
import { registerUserTools } from './tools/users';
import { registerStripeTools } from './tools/stripe';
import { registerContentTools } from './tools/content';
import { registerMonitoringTools } from './tools/monitoring';
import { registerLeadsTools } from './tools/leads';
import { registerFeedbackTools } from './tools/feedback';
import { registerErrorsTools } from './tools/errors';
import { registerNewsletterTools } from './tools/newsletter';
import { registerCampaignTools } from './tools/campaign';
import { registerResourcesTools } from './tools/resources';
import { registerAdvancedTools } from './tools/advanced';
import { registerOrganizationTools } from './tools/organizations';
import { registerStaffTools } from './tools/staff';
import { registerTimedLicenseTools } from './tools/timed-licenses';
import { registerAsrTools } from './tools/asr';
import { registerGitHubTools } from './tools/github';
import { registerResources } from './resources';
import { registerPrompts } from './prompts';
import { registerUserFeatureTools } from './user/tools';
import { registerB2bTools } from './b2b/tools';
import { scopedServer, staffRoleOf, isScope, B2B_SCOPE, USER_SCOPE, type Role, type Scope } from './roles';
import { getRequestContext } from './request-context';

/** The admin surface: every staff tool/resource/prompt, gated by the role's allowlist. */
function registerStaffCapabilities(server: McpServer, role: Role): void {
  registerStatsTools(server);
  registerUserTools(server);
  registerStripeTools(server);
  registerContentTools(server);
  registerMonitoringTools(server);
  registerLeadsTools(server);
  registerFeedbackTools(server);
  registerErrorsTools(server);
  registerNewsletterTools(server);
  registerCampaignTools(server);
  registerResourcesTools(server);
  registerAdvancedTools(server);
  registerOrganizationTools(server);
  registerStaffTools(server);
  registerTimedLicenseTools(server);
  registerAsrTools(server);
  registerGitHubTools(server);
  registerResources(server, role);
  registerPrompts(server);
}

/**
 * Build an initializeServer for a set of granted scopes. The server registers
 * the UNION of what the scopes unlock, so a principal never lists, exposes, or
 * invokes a capability outside its grant:
 *   - a staff role registers the admin surface through the role-scoped Proxy
 *     (admin sees everything, other roles only their allowlist);
 *   - `user` registers the token user's own career tools;
 *   - `b2b` registers the read-only cohort/progress tools.
 * Capability names are unique across the three groups (guarded in roles.test.ts).
 */
export function initServerForScopes(scopes: Iterable<Scope>): (server: McpServer) => void {
  const granted = new Set<string>(scopes);
  return (server: McpServer) => {
    const staffRole = staffRoleOf(granted);
    if (staffRole) registerStaffCapabilities(scopedServer(server, staffRole), staffRole);
    if (granted.has(USER_SCOPE)) registerUserFeatureTools(server);
    if (granted.has(B2B_SCOPE)) registerB2bTools(server);
  };
}

/**
 * The route's initializer. mcp-handler builds a fresh McpServer per request, so
 * this reads the scopes dispatch() placed in the request context and registers
 * only those. No context (never expected: dispatch() 401s first) registers
 * nothing, failing closed.
 */
export function initServerForRequest(server: McpServer): void {
  const ctx = getRequestContext();
  if (!ctx) return;
  initServerForScopes([...ctx.scopes].filter(isScope))(server);
}
