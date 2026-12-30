import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { api } from '../../../../../convex/_generated/api';
import { getConvexClient } from '@/lib/convex-client';
import { getStripeClient } from '@/lib/billing/stripe';
import {
  cancelStripeSubscriptionIfLive,
  disputeActionFor,
  findEntitlementForPaymentIntent,
  isLatestSubscriptionPayment,
  isPaymentRefunded,
} from '@/lib/billing/payment-entitlement';
import { parsePlanCode, resolvePlanCodeFromPriceId } from '@/lib/billing/resolve-plan-code';
import { idOf } from '../../../../../convex/lib/billingEventSummary';
import { recordStripeEventFailure } from '@/lib/billing/record-event-failure';
import { checkoutPaidAt } from '@/lib/billing/purchase-confirmation';
import { checkoutGrant, checkoutPlanCode } from '@/lib/billing/checkout-grant';

/**
 * Webhook payloads follow the API version set on the Stripe endpoint, not the
 * SDK pin. Endpoints older than 2025-03-31 carry the period on the
 * subscription and the subscription id on the invoice itself.
 */
type LegacySubscriptionFields = { current_period_start?: number; current_period_end?: number };
type LegacyInvoiceFields = { subscription?: string | { id: string } | null };

function subscriptionPeriod(subscription: Stripe.Subscription) {
  const item = subscription.items.data[0];
  const legacy = subscription as Stripe.Subscription & LegacySubscriptionFields;
  const start = item?.current_period_start ?? legacy.current_period_start;
  const end = item?.current_period_end ?? legacy.current_period_end;
  return {
    currentPeriodStart: start ? start * 1000 : undefined,
    currentPeriodEnd: end ? end * 1000 : undefined,
  };
}

function invoiceSubscriptionId(invoice: Stripe.Invoice): string | undefined {
  const legacy = (invoice as Stripe.Invoice & LegacyInvoiceFields).subscription;
  return idOf(invoice.parent?.subscription_details?.subscription ?? legacy ?? undefined);
}

function mapSubscriptionStatus(
  status: Stripe.Subscription.Status,
): 'active' | 'trialing' | 'past_due' | 'unpaid' | 'incomplete' | 'canceled' {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
    case 'paused':
      return 'past_due';
    case 'unpaid':
      return 'unpaid';
    case 'incomplete':
    case 'incomplete_expired':
      return 'incomplete';
    case 'canceled':
      return 'canceled';
    default:
      return 'incomplete';
  }
}

function assertProcessed(
  result: { status: 'processed' | 'failed'; voucherRejected?: boolean } | undefined,
): asserts result is { status: 'processed'; voucherRejected?: boolean } {
  if (result?.status !== 'processed') {
    throw new Error('Convex did not confirm Stripe event persistence');
  }
}

/**
 * A refund of a purchase with a pending withdrawal resolves it (the admin
 * flow's own refund, or one made in the Stripe Dashboard), so it never stays
 * pending in the admin panel. No-op without a pending request.
 */
async function recordWithdrawalRefund(
  convex: ReturnType<typeof getConvexClient>,
  stripe: Stripe,
  entitlement: { stripeCheckoutSessionId?: string; stripeSubscriptionId?: string },
  charge: Stripe.Charge,
  paymentIntentId: string,
): Promise<{ marked: boolean; endPlan: boolean; stripeSubscriptionId: string | null }> {
  // The event's charge does not reliably carry its refunds: read the newest one.
  const refundId = (await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 1 })).data[0]?.id;
  return convex.mutation(api.withdrawals.recordStripeRefund, {
    bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET ?? '',
    ...(entitlement.stripeCheckoutSessionId && { stripeCheckoutSessionId: entitlement.stripeCheckoutSessionId }),
    ...(entitlement.stripeSubscriptionId && { stripeSubscriptionId: entitlement.stripeSubscriptionId }),
    amountRefundedCents: charge.amount_refunded ?? 0,
    ...(refundId && { refundId }),
  });
}

export async function POST(request: NextRequest) {
  const signature = request.headers.get('stripe-signature');
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!signature || !webhookSecret) {
    return NextResponse.json({ error: 'Webhook signature/secret missing' }, { status: 400 });
  }

  const body = await request.text();
  const stripe = getStripeClient();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (error) {
    console.error('Stripe webhook signature error:', error);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  try {
    const convex = getConvexClient();
    const basePayload = {
      stripeEventId: event.id,
      type: event.type,
      createdAt: event.created * 1000,
      rawPayload: body,
      ...(process.env.STRIPE_WEBHOOK_BRIDGE_SECRET && {
        bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      }),
    };

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;

        // Payment Links (the extra coaching session) are sold outside the app and
        // grant no plan. App checkouts never carry a payment link. The sale is
        // still recorded, tied to the buyer through client_reference_id, so it
        // can be reconciled and refunded.
        if (session.payment_link) {
          // One row per paid sale: a delayed payment is recorded when it lands.
          if (session.payment_status !== 'unpaid') {
            await convex.mutation(api.billing.recordPaymentLinkSale, {
              ...(basePayload.bridgeSecret && { bridgeSecret: basePayload.bridgeSecret }),
              stripeEventId: event.id,
              type: event.type,
              createdAt: basePayload.createdAt,
              stripeCheckoutSessionId: session.id,
              clientReferenceId: session.client_reference_id ?? undefined,
              stripeCustomerId: idOf(session.customer),
            });
          }
          return NextResponse.json({ received: true, ignored: 'payment_link' });
        }

        // A delayed payment method completes the checkout before the money
        // arrives; the plan is granted on async_payment_succeeded instead.
        if (session.payment_status === 'unpaid') {
          return NextResponse.json({ received: true, pending: 'payment' });
        }

        // A retried checkout event can land after the payment was refunded;
        // the refund found no plan to revoke, so grant none now. An open
        // dispute is left to Convex, which stores the plan paused.
        const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : undefined;
        if (paymentIntentId && (await isPaymentRefunded(stripe, paymentIntentId))) {
          console.warn(`[Stripe Webhook] Checkout ${session.id} payment already refunded; no plan granted`);
          return NextResponse.json({ received: true, ignored: 'payment_reversed' });
        }

        const planCode = checkoutPlanCode(session);
        if (!planCode) {
          // Log only metadata KEYS (not values) to avoid persisting customer PII in logs.
          console.error(
            `[Stripe Webhook] Unresolved planCode for checkout ${session.id}. metadataKeys=${Object.keys(session.metadata ?? {}).join(',')}, priceId=${session.line_items?.data?.[0]?.price?.id}`,
          );
          return NextResponse.json({ error: 'planCode unresolved' }, { status: 500 });
        }

        // A paid checkout.session.completed (card) and async_payment_succeeded
        // (delayed methods) are both emitted when the payment lands, so the
        // event time is the payment time.
        const result = await convex.mutation(api.billing.processStripeWebhook, {
          ...basePayload,
          ...checkoutGrant(session, planCode, checkoutPaidAt(session, basePayload.createdAt)),
        });
        assertProcessed(result);
        // A second full-discount voucher grants nothing; a follow-up checkout
        // still opened a Stripe subscription that must not renew.
        if (result.voucherRejected && typeof session.subscription === 'string') {
          await cancelStripeSubscriptionIfLive(stripe, session.subscription);
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const firstItem = subscription.items.data[0];

        // Resolve plan code from metadata or price ID. Without one (legacy
        // prices such as basic_*), Convex applies the status to the row the
        // subscription already has, so a cancellation is never lost.
        const planCode =
          parsePlanCode(subscription.metadata?.planCode) ?? resolvePlanCodeFromPriceId(firstItem?.price?.id);

        const result = await convex.mutation(api.billing.processStripeWebhook, {
          ...basePayload,
          stripeCustomerId: typeof subscription.customer === 'string' ? subscription.customer : undefined,
          stripeSubscriptionId: subscription.id,
          planCode,
          status: mapSubscriptionStatus(subscription.status),
          ...subscriptionPeriod(subscription),
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        });
        assertProcessed(result);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const result = await convex.mutation(api.billing.processStripeWebhook, {
          ...basePayload,
          stripeCustomerId: typeof invoice.customer === 'string' ? invoice.customer : undefined,
          stripeSubscriptionId: invoiceSubscriptionId(invoice),
          status: 'past_due',
        });
        assertProcessed(result);
        break;
      }

      case 'charge.refunded': {
        // A full refund ends the plan the payment bought. Partial refunds are
        // goodwill and keep access, unless they refund a withdrawal.
        const charge = event.data.object as Stripe.Charge;
        const paymentIntentId = idOf(charge.payment_intent);

        if (!charge.refunded) {
          const partial = paymentIntentId ? await findEntitlementForPaymentIntent(stripe, paymentIntentId) : null;
          const withdrawal =
            partial && paymentIntentId
              ? await recordWithdrawalRefund(convex, stripe, partial, charge, paymentIntentId)
              : null;
          // Also on a retry of an event already recorded: canceling is idempotent.
          if (withdrawal?.endPlan && withdrawal.stripeSubscriptionId) {
            // The contract ended with the withdrawal: Follow-up must not renew.
            await cancelStripeSubscriptionIfLive(stripe, withdrawal.stripeSubscriptionId);
          }
          if (!withdrawal?.endPlan) console.log(`[Stripe Webhook] Partial refund on ${charge.id}; plan kept`);
          break;
        }

        const entitlement = paymentIntentId ? await findEntitlementForPaymentIntent(stripe, paymentIntentId) : null;
        if (!paymentIntentId || !entitlement) {
          console.warn(`[Stripe Webhook] ${event.type} ${charge.id} matches no app purchase; nothing to revoke`);
          break;
        }

        if (entitlement.stripeSubscriptionId) {
          // Refunding an older month of a subscription leaves the current
          // period paid; only the latest period's refund ends the plan.
          if (!(await isLatestSubscriptionPayment(stripe, entitlement.stripeSubscriptionId, paymentIntentId))) {
            console.log(`[Stripe Webhook] Refund of an older invoice on ${charge.id}; plan kept`);
            break;
          }
          await cancelStripeSubscriptionIfLive(stripe, entitlement.stripeSubscriptionId);
        }

        // No planCode: the revocation must only touch the row this payment
        // created, never fall back to another active plan of the same user.
        const result = await convex.mutation(api.billing.processStripeWebhook, {
          ...basePayload,
          stripeCustomerId: entitlement.stripeCustomerId ?? idOf(charge.customer),
          stripeCheckoutSessionId: entitlement.stripeCheckoutSessionId,
          stripeSubscriptionId: entitlement.stripeSubscriptionId,
          stripePaymentIntentId: paymentIntentId,
          status: 'canceled',
        });
        assertProcessed(result);
        await recordWithdrawalRefund(convex, stripe, entitlement, charge, paymentIntentId);
        break;
      }

      case 'charge.dispute.created':
      case 'charge.dispute.updated':
      case 'charge.dispute.closed': {
        // Stripe does not order webhooks: act on the dispute's current status.
        const eventDispute = event.data.object as Stripe.Dispute;
        const dispute = await stripe.disputes.retrieve(eventDispute.id);
        const disputeAction = disputeActionFor(dispute.status);
        if (!disputeAction) {
          console.log(`[Stripe Webhook] ${event.type} ${dispute.id} status ${dispute.status}; access unchanged`);
          break;
        }

        const paymentIntentId = idOf(dispute.payment_intent);
        const entitlement = paymentIntentId ? await findEntitlementForPaymentIntent(stripe, paymentIntentId) : null;
        if (!entitlement) {
          console.warn(`[Stripe Webhook] ${event.type} ${dispute.id} matches no app purchase; nothing to change`);
          break;
        }

        // While the dispute is open the Stripe subscription stays live (a
        // canceled one cannot be revived if the dispute is won); it is
        // canceled only once the dispute is lost.
        if (disputeAction === 'finalize' && entitlement.stripeSubscriptionId) {
          await cancelStripeSubscriptionIfLive(stripe, entitlement.stripeSubscriptionId);
        }

        const result = await convex.mutation(api.billing.processStripeWebhook, {
          ...basePayload,
          stripeCustomerId: entitlement.stripeCustomerId,
          stripeCheckoutSessionId: entitlement.stripeCheckoutSessionId,
          stripeSubscriptionId: entitlement.stripeSubscriptionId,
          stripePaymentIntentId: paymentIntentId,
          stripeDisputeId: dispute.id,
          disputeAction,
          ...(disputeAction !== 'restore' && { status: 'canceled' as const }),
        });
        assertProcessed(result);
        break;
      }

      case 'checkout.session.async_payment_failed': {
        // Nothing was granted for the unpaid checkout, so there is nothing to undo.
        const session = event.data.object as Stripe.Checkout.Session;
        console.warn(`[Stripe Webhook] Delayed payment failed for checkout ${session.id}`);
        break;
      }

      default: {
        console.log(`Unhandled Stripe event type: ${event.type}`);
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Stripe webhook processing error:', error);
    // The mutation rolled back its own failed status: keep a record for review.
    await recordStripeEventFailure(getConvexClient(), {
      stripeEventId: event.id,
      type: event.type,
      createdAt: event.created * 1000,
      rawPayload: body,
      error,
    });
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
