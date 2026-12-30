import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { z } from 'zod';
import { api } from '../../../../../convex/_generated/api';
import { getStripeClient } from '@/lib/billing/stripe';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { convexErrorCode } from '@/lib/api/utils';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { ACCOUNT_DELETE_ERRORS, confirmationMatches } from '../../../../../convex/lib/accountDeletion';

export const maxDuration = 30;

const schema = z.object({ confirmation: z.string().trim().min(1).max(320) });

/** Ends a recurring subscription now; one that Stripe no longer has counts as ended. */
async function cancelSubscription(stripe: Stripe, subscriptionId: string): Promise<void> {
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (error) {
    if ((error as { code?: string }).code === 'resource_missing') return;
    const current = await stripe.subscriptions.retrieve(subscriptionId).catch(() => null);
    if (current?.status === 'canceled' || current?.status === 'incomplete_expired') return;
    throw error;
  }
}

/**
 * Self-service account deletion (GDPR art. 17). Order matters: blockers are
 * checked before Stripe, live recurring subscriptions are cancelled before
 * any data goes, and only then Convex revokes access and erases the account.
 */
async function handler(request: NextRequest, auth: AuthContext): Promise<NextResponse> {
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  // Checked here too, before Stripe: a wrong confirmation must not cancel anything.
  if (!parsed.success || !confirmationMatches(parsed.data.confirmation, auth.email)) {
    return NextResponse.json({ success: false, code: ACCOUNT_DELETE_ERRORS.confirmationMismatch }, { status: 400 });
  }

  const preflight = await auth.convex.query(api.accountData.getDeletionPreflight, {});
  if (preflight.blockers.length > 0) {
    return NextResponse.json(
      { success: false, code: preflight.blockers[0], organizations: preflight.ownedOrganizations },
      { status: 409 },
    );
  }

  if (preflight.liveSubscriptionIds.length > 0) {
    try {
      const stripe = getStripeClient();
      for (const subscriptionId of preflight.liveSubscriptionIds) {
        await cancelSubscription(stripe, subscriptionId);
      }
    } catch (error) {
      console.error('Account deletion: subscription cancel failed:', error);
      return NextResponse.json({ success: false, code: ACCOUNT_DELETE_ERRORS.billingUnavailable }, { status: 502 });
    }
  }

  try {
    await auth.convex.mutation(api.accountData.deleteMyAccount, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      confirmation: parsed.data.confirmation,
    });
  } catch (error) {
    const code = convexErrorCode(error);
    if (code === ACCOUNT_DELETE_ERRORS.confirmationMismatch) {
      return NextResponse.json({ success: false, code }, { status: 400 });
    }
    if (code === ACCOUNT_DELETE_ERRORS.organizationOwner) {
      return NextResponse.json({ success: false, code }, { status: 409 });
    }
    console.error('Account deletion failed:', error);
    return NextResponse.json({ success: false, code: ACCOUNT_DELETE_ERRORS.failed }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}

export const POST = withRateLimit(withAuth(handler));
