import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getStripeClient } from '../stripe-client';
import { getStripePriceId } from '@/lib/constants/billing';
import { buildCouponParams, buildPromotionCodeParams, COUPON_PLAN_CODES } from '@/lib/billing/coupon-policy';
import { jsonResult, runTool, runDestructive } from '../tool-helpers';

/**
 * Stripe management tools (direct SDK). Coupon/promo creation, refunds, and
 * read-only charge/subscription/promo lookups. All run against the same Stripe
 * account + pinned API version as the billing webhooks.
 */
export function registerStripeTools(server: McpServer): void {
  server.registerTool(
    'stripe_create_coupon',
    {
      title: 'Create a Stripe coupon',
      description:
        'Create a coupon under the coupon policy. Provide exactly one of percent_off or amount_off (amount_off requires currency, in the smallest unit e.g. cents) and the plan_codes it is for. Expires after 30 days unless redeem_by is set. A full discount (100%, or an amount covering the plan price) defaults to one redemption and only applies once; a partial discount requires max_redemptions.',
      inputSchema: {
        plan_codes: z
          .array(z.enum(COUPON_PLAN_CODES))
          .min(1)
          .describe('Plans the coupon applies to; it is restricted to their Stripe products.'),
        percent_off: z.number().gt(0).max(100).optional().describe('Percent discount (1-100).'),
        amount_off: z.number().int().positive().optional().describe('Fixed discount in the smallest currency unit.'),
        currency: z.string().length(3).optional().describe('ISO currency for amount_off, e.g. "eur".'),
        duration: z
          .enum(['once', 'repeating', 'forever'])
          .optional()
          .describe('Discount duration (default once; full discounts must be once).'),
        duration_in_months: z.number().int().positive().optional().describe('Required when duration is repeating.'),
        name: z.string().optional().describe('Display name shown to customers.'),
        id: z.string().optional().describe('Custom coupon id (defaults to a generated one).'),
        max_redemptions: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Total redemption cap (default 1 for a full discount; required otherwise).'),
        redeem_by: z
          .number()
          .int()
          .optional()
          .describe('Unix timestamp (seconds) after which it cannot be redeemed (default now + 30 days).'),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('stripe_create_coupon', args, async () => {
        const stripe = getStripeClient();
        const targets = await Promise.all(
          args.plan_codes.map(async (planCode) => {
            const price = await stripe.prices.retrieve(getStripePriceId(planCode));
            return {
              planCode,
              product: typeof price.product === 'string' ? price.product : price.product.id,
              unitAmount: price.unit_amount,
              currency: price.currency,
            };
          }),
        );
        const coupon = await stripe.coupons.create(buildCouponParams(args, targets));
        return jsonResult(coupon);
      }),
  );

  server.registerTool(
    'stripe_create_promotion_code',
    {
      title: 'Create a promotion code',
      description:
        'Create a customer-facing promotion code for a coupon made with stripe_create_coupon (other coupons are refused). code is the string customers type; if omitted Stripe generates one. Defaults: expires in 30 days (never after the coupon), first-time customers only, one redemption for a full discount; a partial discount requires max_redemptions. customer restricts the code to one Stripe customer.',
      inputSchema: {
        coupon: z.string().describe('Coupon id the code applies.'),
        code: z.string().optional().describe('Customer-facing code (e.g. LAUNCH20). Auto-generated if omitted.'),
        active: z.boolean().optional().describe('Whether the code is active (default true).'),
        max_redemptions: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Redemption cap (default 1 for a full discount; required otherwise).'),
        expires_at: z
          .number()
          .int()
          .optional()
          .describe('Unix timestamp (seconds) when the code expires (default now + 30 days; never after the coupon).'),
        first_time_transaction: z
          .boolean()
          .optional()
          .describe('Restrict to customers with no prior payment (default true).'),
        customer: z.string().optional().describe('Only this Stripe customer (cus_...) can redeem the code.'),
        minimum_amount: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Minimum order amount in smallest currency unit.'),
        minimum_amount_currency: z.string().length(3).optional().describe('ISO currency for minimum_amount.'),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('stripe_create_promotion_code', args, async () => {
        const stripe = getStripeClient();
        const coupon = await stripe.coupons.retrieve(args.coupon);
        const promo = await stripe.promotionCodes.create(buildPromotionCodeParams(args, coupon));
        return jsonResult(promo);
      }),
  );

  server.registerTool(
    'stripe_list_promotion_codes',
    {
      title: 'List promotion codes',
      description: 'List promotion codes, optionally filtered by active state, code, or coupon.',
      inputSchema: {
        active: z.boolean().optional().describe('Filter by active state.'),
        code: z.string().optional().describe('Filter by exact code.'),
        coupon: z.string().optional().describe('Filter by coupon id.'),
        limit: z.number().int().positive().max(100).optional().describe('Max results (default 10).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ active, code, coupon, limit }) =>
      runTool(async () => {
        const stripe = getStripeClient();
        const res = await stripe.promotionCodes.list({ active, code, coupon, limit: limit ?? 10 });
        return jsonResult(res.data);
      }),
  );

  server.registerTool(
    'stripe_deactivate_promotion_code',
    {
      title: 'Deactivate a promotion code',
      description: 'Set a promotion code inactive so it can no longer be redeemed (promotion codes cannot be deleted).',
      inputSchema: {
        id: z.string().describe('Promotion code id (promo_...).'),
      },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('stripe_deactivate_promotion_code', { id }, async () => {
        const stripe = getStripeClient();
        return jsonResult(await stripe.promotionCodes.update(id, { active: false }));
      }),
  );

  server.registerTool(
    'stripe_create_refund',
    {
      title: 'Create a refund',
      description:
        'Refund a charge or payment intent. Provide exactly one of charge or payment_intent. Omit amount for a full refund; amount is in the smallest currency unit.',
      inputSchema: {
        charge: z.string().optional().describe('Charge id (ch_...).'),
        payment_intent: z.string().optional().describe('PaymentIntent id (pi_...).'),
        amount: z.number().int().positive().optional().describe('Partial refund amount in smallest currency unit.'),
        reason: z.enum(['duplicate', 'fraudulent', 'requested_by_customer']).optional().describe('Refund reason.'),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('stripe_create_refund', args, async () => {
        const { charge, payment_intent, amount, reason } = args;
        if ((charge == null) === (payment_intent == null)) {
          throw new Error('Provide exactly one of charge or payment_intent.');
        }
        const stripe = getStripeClient();
        return jsonResult(await stripe.refunds.create({ charge, payment_intent, amount, reason }));
      }),
  );

  server.registerTool(
    'stripe_list_charges',
    {
      title: 'List charges',
      description: 'List recent charges, optionally filtered by customer id.',
      inputSchema: {
        customer: z.string().optional().describe('Filter by Stripe customer id (cus_...).'),
        limit: z.number().int().positive().max(100).optional().describe('Max results (default 10).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ customer, limit }) =>
      runTool(async () => {
        const stripe = getStripeClient();
        const res = await stripe.charges.list({ customer, limit: limit ?? 10 });
        return jsonResult(res.data);
      }),
  );

  server.registerTool(
    'stripe_get_subscription',
    {
      title: 'Get a subscription',
      description: 'Retrieve a Stripe subscription by id.',
      inputSchema: {
        subscriptionId: z.string().describe('Stripe subscription id (sub_...).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ subscriptionId }) =>
      runTool(async () => {
        const stripe = getStripeClient();
        return jsonResult(await stripe.subscriptions.retrieve(subscriptionId));
      }),
  );
}
