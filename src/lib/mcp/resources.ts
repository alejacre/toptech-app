import type { McpServer } from '@modelcontextprotocol/server';
import { isStripeLiveMode } from './stripe-client';
import { ROLES, ROLE_ENV_VARS, previousKeyEnvVar, type Role } from './roles';
import { staticKeyStatus } from './static-keys';
import { PLAN_CATALOGUE, type BillingPlanCode, type PlanDefinition } from '@/lib/constants/plans';

/**
 * Static reference resources: the billing plan matrix (read from the plan
 * catalogue the server enforces) and deployment/env info.
 */
export function registerResources(server: McpServer, role: Role): void {
  server.registerResource(
    'billing-plans',
    'toptech://billing/plans',
    {
      title: 'Billing plans',
      description:
        'Plan codes, model tiers, usage windows and per-feature limits, from the plan catalogue (src/lib/constants/plans.ts). mockInterview is minutes of voice interview; every other limit is uses.',
      mimeType: 'application/json',
    },
    (uri) => {
      const plans = billingPlans();
      return {
        contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(plans, null, 2) }],
      };
    },
  );

  server.registerResource(
    'env-info',
    'toptech://env',
    {
      title: 'Deployment env info',
      description:
        'App URL and Stripe mode (live/test) for the running MCP deployment; the admin role also sees static staff key expiry.',
      mimeType: 'application/json',
    },
    (uri) => {
      const info = {
        appUrl: process.env.NEXT_PUBLIC_APP_URL ?? 'https://toptech.es',
        convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL ?? null,
        stripeMode: isStripeLiveMode() ? 'live' : 'test',
        // Expiry of each static staff key (never the key itself), so a coming
        // rotation is visible. Admin only: other roles must not
        // learn when another role's key is weakest.
        ...(role === 'admin' ? { staticKeys: staticKeyExpiries() } : {}),
      };
      return {
        contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(info, null, 2) }],
      };
    },
  );
}

function staticKeyExpiries(): Record<string, unknown> {
  return Object.fromEntries(
    ROLES.map((r) => {
      const previous = process.env[previousKeyEnvVar(r)];
      const status = staticKeyStatus(process.env[ROLE_ENV_VARS[r]]);
      return [r, previous ? { ...status, previous: staticKeyStatus(previous) } : status];
    }),
  );
}

/** How long a plan's usage counts: its days for a one-off plan, else its usage window. */
function windowOf(plan: PlanDefinition): string {
  if (plan.term.kind === 'oneOff') return `${plan.term.days}-day`;
  if (plan.term.kind === 'timed') return 'talk pass (the licence window)';
  return plan.usageWindow;
}

function noteOf(plan: PlanDefinition): string | undefined {
  if (plan.term.kind === 'timed') return 'Granted by a running timed licence (talk pass); not sold.';
  if (plan.term.kind !== 'none' && !plan.onSale) return 'No longer sold; existing holders keep it.';
  return undefined;
}

/** The `billing-plans` resource: every current plan, the legacy codes and the account overrides. */
function billingPlans(): Record<string, unknown> {
  const codes = Object.keys(PLAN_CATALOGUE) as BillingPlanCode[];
  const current = codes.filter((code) => !(PLAN_CATALOGUE[code] as PlanDefinition).legacyOf);
  return {
    ...Object.fromEntries(
      current.map((code) => {
        const plan: PlanDefinition = PLAN_CATALOGUE[code];
        const note = noteOf(plan);
        return [
          code,
          { modelTier: plan.modelTier, window: windowOf(plan), perFeatureLimits: plan.limits, ...(note && { note }) },
        ];
      }),
    ),
    legacy: {
      codes: codes.filter((code) => (PLAN_CATALOGUE[code] as PlanDefinition).legacyOf),
      note: 'Kept in the schema for old purchases; each grants the plan in its catalogue entry (legacyOf).',
    },
    overrides: {
      isAdmin: 'unlimited, reported as Elite (elite_6m_1500); only an internal ceiling applies',
      isTester: 'unlimited, reported as Elite (elite_6m_1500), for 30 days from testerActivatedAt',
      userLimits:
        'per-user per-feature overrides; ignored for admin, active tester and allowlisted accounts, which have no limit',
      whitelistedEmails:
        'no per-feature limit (only an internal ceiling); the account keeps its own plan and model tier',
    },
  };
}
