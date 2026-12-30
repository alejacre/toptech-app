import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';

/**
 * Canned workflow prompts. Each returns a single user message that guides the
 * client through a multi-tool admin workflow.
 */
export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'diagnose-user',
    {
      title: 'Diagnose a user',
      description: 'Guided billing/entitlement diagnosis for one user by email.',
      argsSchema: { email: z.string().describe('User email to diagnose.') },
    },
    ({ email }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Diagnose the account for ${email}. Steps:`,
              `1. Call users_billing_diagnostics with email="${email}" to get the user row, Stripe customers, subscriptions, limit overrides, and recent billing events.`,
              `2. If a Stripe customer id is present, call stripe_list_charges with that customer to see payment history.`,
              `3. If there is an active subscription with a Stripe subscription id, call stripe_get_subscription to confirm its live state.`,
              `4. Summarize: current plan + entitlements, whether Stripe and Convex agree, any blocked/whitelist/tester flags, and anything that looks wrong (e.g. paid in Stripe but no active Convex subscription).`,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'weekly-report',
    {
      title: 'Weekly report',
      description: 'Pull all stats and produce a concise weekly summary.',
    },
    () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Produce a weekly TopTech report. Gather data by calling the tools available to you (skip any that are not exposed to your role):',
              '- stats_dashboard (totals + last 7/30 day activity)',
              '- stats_analytics (daily breakdown + week-over-week)',
              '- stats_funnel (per-feature conversion + signup/pricing/checkout/purchase funnel)',
              '- stats_coupon_acquisition (new users split by coupon usage)',
              '- stats_acquisition with days: 7 (new users of the last 7 days, onboarding and purchases per first-touch campaign; tagged = from a campaign link, attributed = any known origin; it defaults to 30 days otherwise)',
              '- stats_newsletter (subscriber counts)',
              '- clarity_traffic (last 3 days UX signals)',
              '- stats_errors (recent errors  -  admin only; omit its section if the tool is unavailable)',
              'Then write a concise summary: growth vs last week, top-performing features, funnel drop-offs, any UX red flags (rage/dead clicks, script errors), and error hotspots if you had access. Lead with the headline numbers.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'create-promo',
    {
      title: 'Create a promo',
      description: 'Guided coupon + promotion code creation.',
      argsSchema: {
        discount: z.string().describe('Discount, e.g. "20%" or "€10".'),
        code: z.string().describe('Customer-facing promo code, e.g. LAUNCH20.'),
      },
    },
    ({ discount, code }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Create a promotion for ${discount} redeemable with code "${code}". Steps:`,
              `1. Decide coupon params from "${discount}": a percentage → percent_off; a fixed amount → amount_off (smallest currency unit, e.g. cents) plus currency (eur).`,
              `2. Call stripe_create_coupon with those params (default duration "once" unless told otherwise). Confirm the discount type and amount before creating.`,
              `3. Call stripe_create_promotion_code with the new coupon id and code="${code}".`,
              `4. Report the coupon id, promotion code id, and the exact code customers should enter. Note the current Stripe mode (test vs live) from the toptech://env resource.`,
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
