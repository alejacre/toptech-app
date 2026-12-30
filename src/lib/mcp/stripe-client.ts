import { getStripeClient } from '@/lib/billing/stripe';

/**
 * The MCP tools reuse the app's existing Stripe singleton (apiVersion pinned in
 * src/lib/billing/stripe.ts) so coupon/refund operations run against the same
 * account and API version as the billing webhooks.
 */
export { getStripeClient };

/** True when the configured Stripe secret key is a live-mode key. */
export function isStripeLiveMode(): boolean {
  return (process.env.STRIPE_SECRET_KEY ?? '').startsWith('sk_live_');
}
