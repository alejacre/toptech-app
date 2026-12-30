import { api } from '../../../convex/_generated/api';
import type { getConvexClient } from '@/lib/convex-client';

/**
 * Best-effort failed-event record after a Stripe event could not be processed.
 * `billing.processStripeWebhook` rethrows so its partial writes roll back,
 * which drops its own failed status too; this writes it in a separate
 * transaction. Never throws: the caller's 500 (Stripe retries) must stand.
 */
export async function recordStripeEventFailure(
  convex: Pick<ReturnType<typeof getConvexClient>, 'mutation'>,
  event: { stripeEventId: string; type: string; createdAt: number; rawPayload?: string; error: unknown },
): Promise<void> {
  try {
    await convex.mutation(api.billing.recordStripeEventFailure, {
      ...(process.env.STRIPE_WEBHOOK_BRIDGE_SECRET && { bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET }),
      stripeEventId: event.stripeEventId,
      type: event.type,
      createdAt: event.createdAt,
      rawPayload: event.rawPayload,
      error: event.error instanceof Error ? event.error.message : 'Unknown billing webhook error',
    });
  } catch (recordError) {
    console.error(
      '[billing] failed-event record not written:',
      recordError instanceof Error ? recordError.message : 'unknown',
    );
  }
}
