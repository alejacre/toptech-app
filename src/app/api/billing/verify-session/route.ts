import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { api } from '../../../../../convex/_generated/api';
import { getStripeClient } from '@/lib/billing/stripe';
import { cancelStripeSubscriptionIfLive } from '@/lib/billing/payment-entitlement';
import { recordStripeEventFailure } from '@/lib/billing/record-event-failure';
import { checkoutPaidAt } from '@/lib/billing/purchase-confirmation';
import { checkoutGrant, checkoutPlanCode } from '@/lib/billing/checkout-grant';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit } from '@/lib/api/with-rate-limit';

export const maxDuration = 30;

const schema = z.object({
  sessionId: z.string().min(1),
});

async function handler(request: NextRequest, auth: AuthContext): Promise<NextResponse> {
  try {
    const { sessionId } = schema.parse(await request.json());

    const stripe = getStripeClient();
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['line_items.data.price', 'payment_intent.latest_charge'],
    });

    if (session.status !== 'complete' || session.payment_status !== 'paid') {
      return NextResponse.json({ success: false, error: 'Sesión de pago no completada' }, { status: 400 });
    }

    // Only the app user who started this checkout may claim it. Checking
    // before any customer linking keeps a leaked session id (or a Payment
    // Link sale, which has no app owner) from attaching the buyer's Stripe
    // customer, and with it their billing portal, to the caller.
    const user = await auth.convex.query(api.users.currentUser, {});
    if (session.payment_link || !user?._id || session.metadata?.appUserId !== user._id) {
      return NextResponse.json({ success: false, error: 'Sesión no válida' }, { status: 403 });
    }

    let customer = await auth.convex.query(api.billing.getMyStripeCustomer, {});

    if (!customer?.stripeCustomerId && typeof session.customer === 'string') {
      await auth.convex.mutation(api.billing.upsertCustomerForCurrentUser, {
        bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
        stripeCustomerId: session.customer,
      });
      customer = await auth.convex.query(api.billing.getMyStripeCustomer, {});
    }

    if (!customer?.stripeCustomerId) {
      return NextResponse.json({ success: false, error: 'No hay cliente Stripe asociado' }, { status: 400 });
    }

    if (session.customer !== customer.stripeCustomerId) {
      return NextResponse.json({ success: false, error: 'Sesión no válida' }, { status: 403 });
    }

    const alreadyActive = await auth.convex.query(api.billing.hasActiveSubscriptionForSession, {
      stripeCheckoutSessionId: sessionId,
    });
    if (alreadyActive) {
      return NextResponse.json({ success: true, alreadyProcessed: true });
    }

    const planCode = checkoutPlanCode(session);
    if (!planCode) {
      console.error(
        `[verify-session] Unresolved planCode for session ${sessionId}. metadata=${JSON.stringify(session.metadata)}, priceId=${session.line_items?.data?.[0]?.price?.id}`,
      );
      return NextResponse.json({ success: false, error: 'Plan no identificado' }, { status: 500 });
    }

    const verifyEvent = {
      stripeEventId: `verify_${sessionId}`,
      type: 'checkout.session.completed',
      createdAt: session.created * 1000,
    };
    const webhookResult = await auth.convex
      .mutation(api.billing.processStripeWebhook, {
        ...(process.env.STRIPE_WEBHOOK_BRIDGE_SECRET && {
          bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
        }),
        ...verifyEvent,
        ...checkoutGrant(session, planCode, checkoutPaidAt(session)),
      })
      .catch(async (error: unknown) => {
        // The mutation rolled back its own failed status: keep a record for review.
        await recordStripeEventFailure(auth.convex, { ...verifyEvent, error });
        throw error;
      });
    if (webhookResult?.status !== 'processed') {
      throw new Error('Convex did not confirm Stripe event persistence');
    }
    if ('voucherRejected' in webhookResult && webhookResult.voucherRejected) {
      if (typeof session.subscription === 'string') {
        await cancelStripeSubscriptionIfLive(stripe, session.subscription);
      }
      return NextResponse.json(
        {
          success: false,
          code: 'VOUCHER_ALREADY_USED',
          error: 'Esta cuenta ya usó un código de descuento total.',
        },
        { status: 409 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Billing verify-session error:', error);
    const message = error instanceof z.ZodError ? 'Payload inválido' : 'Error al verificar la sesión';

    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const POST = withRateLimit(withAuth(handler));
