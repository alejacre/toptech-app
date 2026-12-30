import { NextRequest, NextResponse } from 'next/server';
import { ConvexError } from 'convex/values';
import { z } from 'zod';
import { api } from '../../../../../convex/_generated/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import { getStripeClient } from '@/lib/billing/stripe';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit } from '@/lib/api/with-rate-limit';

export const maxDuration = 30;

const schema = z.object({
  subscriptionId: z.string().min(1).max(64),
  locale: z.enum(['es', 'en', 'fr', 'it']).optional(),
});

const WITHDRAWAL_ERRORS = new Set(['WITHDRAWAL_NOT_ALLOWED', 'WITHDRAWAL_PERIOD_OVER']);

/**
 * "Desistir del contrato aquí" (TRLGDCU art. 106). Convex checks the caller
 * owns a paid plan inside its 14 days and records the request (bridge-gated,
 * so only this route reaches it); then, for Follow-up, the Stripe
 * subscription stops renewing at the end of the paid month. A Stripe failure
 * keeps the request and flags it (`renewalStopFailed`) for the admin; the
 * admin refund cancels the subscription anyway.
 */
async function handler(request: NextRequest, auth: AuthContext): Promise<NextResponse> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 400 });
  }
  const { subscriptionId, locale } = parsed.data;

  let result: {
    requestedAt: number;
    alreadyRequested: boolean;
    stopRenewal: string | null;
    renewalStopFailed: boolean;
  };
  try {
    result = await auth.convex.mutation(api.withdrawals.requestWithdrawal, {
      subscriptionId: subscriptionId as Id<'billingSubscriptions'>,
      ...(locale && { locale }),
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET ?? '',
    });
  } catch (error) {
    if (error instanceof ConvexError && WITHDRAWAL_ERRORS.has(String(error.data))) {
      return NextResponse.json({ success: false, error: String(error.data) }, { status: 409 });
    }
    // Not a Convex id at all (a tampered request): the caller's fault, not ours.
    if (error instanceof Error && /ArgumentValidationError|does not match validator/.test(error.message)) {
      return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 400 });
    }
    console.error('[billing] withdrawal failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ success: false, error: 'Withdrawal failed' }, { status: 500 });
  }

  if (result.stopRenewal) {
    const setFailed = (failed: boolean) =>
      auth.convex
        .mutation(api.withdrawals.setRenewalStopFailed, {
          subscriptionId: subscriptionId as Id<'billingSubscriptions'>,
          failed,
          bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET ?? '',
        })
        .catch(() => undefined);
    try {
      // Setting the flag twice is harmless, so no idempotency key is needed.
      await getStripeClient().subscriptions.update(result.stopRenewal, { cancel_at_period_end: true });
      // A later click that succeeds clears the admin's warning.
      if (result.renewalStopFailed) await setFailed(false);
    } catch (error) {
      console.error(
        `[billing] withdrawal: could not stop the renewal of ${result.stopRenewal}:`,
        error instanceof Error ? error.message : 'unknown error',
      );
      // The withdrawal stands; the admin sees the renewal is still on and stops it in Stripe.
      await setFailed(true);
    }
  }

  return NextResponse.json({
    success: true,
    data: { requestedAt: result.requestedAt, alreadyRequested: result.alreadyRequested },
  });
}

export const POST = withRateLimit(withAuth(handler));
