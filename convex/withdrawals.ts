import { ConvexError, v } from 'convex/values';
import type { GenericDatabaseReader } from 'convex/server';
import { internal } from './_generated/api';
import type { DataModel, Doc, Id } from './_generated/dataModel';
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from './_generated/server';
import { getAuthUserId } from './auth';
import { requireAdmin, requireAuthenticatedUser } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { endPlan, isGiftSubscription, isLive } from './lib/billingHelpers';
import { includedSessionsFor } from './lib/coachingSessions';
import { PLAN_CATALOGUE } from '../src/lib/constants/plans';
import { purchaseConfirmationLocaleValidator, toPurchaseConfirmationLocale } from './lib/validators';
import {
  isWithdrawalPlan,
  REFUND_AFTER_NOTICE_MS,
  suggestWithdrawalRefund,
  withdrawalDeadline,
} from './lib/withdrawal';
import { PURCHASE_CONFIRMATION_MAX_ATTEMPTS, PURCHASE_CONFIRMATION_RETRY_DELAYS_MS } from './purchaseConfirmations';

/**
 * Right of withdrawal (desistimiento, TRLGDCU arts. 102-108, Directive
 * 2011/83/EU art. 11a): the in-app button in "Plan y facturación", its
 * acknowledgement email and the admin's view of pending requests. The refund
 * itself is the admin "cancel with refund" (`admin.adminCancelWithRefund`).
 */

type Db = GenericDatabaseReader<DataModel>;
const MAX_NOTE_LENGTH = 500;

/** Bought through Stripe, not provisioned by an admin. */
function isStripePurchase(subscription: Doc<'billingSubscriptions'>): boolean {
  return !!(subscription.stripeCheckoutSessionId || subscription.stripeSubscriptionId);
}

/** When the purchase was paid (the 14 days count from it), what was paid and in which language. */
export async function purchaseOf(db: Db, subscription: Doc<'billingSubscriptions'>) {
  const sessionId = subscription.stripeCheckoutSessionId;
  const confirmation = sessionId
    ? await db
        .query('purchaseConfirmations')
        .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', sessionId))
        .first()
    : null;
  const purchasedAt = confirmation?.paidAt ?? subscription.createdAt;
  const listPrice = isWithdrawalPlan(subscription.planCode)
    ? PLAN_CATALOGUE[subscription.planCode].listPriceCents
    : undefined;
  return {
    purchasedAt,
    deadline: withdrawalDeadline(purchasedAt),
    pricePaidCents: confirmation?.amountTotal ?? listPrice,
    currency: confirmation?.currency ?? 'eur',
    locale: confirmation?.locale,
    contractVersion: confirmation?.contractVersion,
  };
}

/** The purchase's live withdrawal request (received or refunded); a rejected one does not count. */
export async function withdrawalOf(
  db: Db,
  subscriptionId: Id<'billingSubscriptions'>,
): Promise<Doc<'withdrawalRequests'> | null> {
  const rows = await db
    .query('withdrawalRequests')
    .withIndex('by_subscription', (q) => q.eq('billingSubscriptionId', subscriptionId))
    .take(20);
  return rows.find((row) => row.status !== 'rejected') ?? null;
}

/** A browser clock this far ahead (or the end of "today") is read as now; further is refused. */
const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

/**
 * The notice the refund counts from, checked for an admin refund: the
 * recorded request, else the notice date the admin entered (an email
 * withdrawal; at most now on the server clock, not before the purchase),
 * else now. The notice must fall inside the 14-day withdrawal period, the
 * refund is allowed until 14 days after it, and a purchase is refunded once.
 */
export async function resolveRefundNotice(
  db: Db,
  subscription: Doc<'billingSubscriptions'>,
  {
    noticeAt,
    now,
    acceptStripeRefunded = false,
  }: {
    noticeAt?: number;
    now: number;
    /** Step 2 of an admin refund whose Stripe webhook already marked the request. */
    acceptStripeRefunded?: boolean;
  },
): Promise<{ request: Doc<'withdrawalRequests'> | null; noticeAt: number }> {
  const request = await withdrawalOf(db, subscription._id);
  if (request?.status === 'refunded' && !(acceptStripeRefunded && request.refundSource === 'stripe')) {
    throw new Error('This withdrawal was already refunded; refund any difference in Stripe.');
  }
  const { purchasedAt, deadline } = await purchaseOf(db, subscription);
  let notice = now;
  if (request) {
    notice = request.requestedAt;
  } else if (noticeAt !== undefined) {
    if (noticeAt > now + CLOCK_SKEW_MS) throw new Error('The notice date is in the future.');
    notice = Math.min(noticeAt, now);
    if (notice < purchasedAt) throw new Error('The notice date is before the purchase.');
  }
  if (notice > deadline) {
    throw new Error(
      `Notice after the 14-day withdrawal period, which ended ${new Date(deadline).toISOString()}. Enter the date the notice arrived.`,
    );
  }
  if (now > notice + REFUND_AFTER_NOTICE_MS) {
    throw new Error(
      `Refund window expired: the notice arrived ${Math.floor((now - notice) / 86_400_000)} days ago (limit: 14 days after the notice).`,
    );
  }
  return { request, noticeAt: notice };
}

/**
 * Record that a withdrawal was refunded (after Stripe refunded and the plan
 * was revoked): the existing request, or a new one for a notice that came by
 * email or that the admin records.
 */
export async function markWithdrawalRefunded(
  ctx: Pick<MutationCtx, 'db'>,
  subscription: Doc<'billingSubscriptions'>,
  input: {
    request: Doc<'withdrawalRequests'> | null;
    noticeAt: number;
    adminId: Id<'users'>;
    source: 'email' | 'admin';
    refundAmountCents?: number;
    refundId?: string;
    note?: string;
    now: number;
  },
): Promise<void> {
  const resolution = {
    status: 'refunded' as const,
    refundSource: 'admin' as const,
    resolvedAt: input.now,
    resolvedBy: input.adminId,
    ...(input.refundAmountCents !== undefined && { refundAmountCents: input.refundAmountCents }),
    ...(input.refundId && { refundId: input.refundId }),
    ...(input.note && { note: input.note.slice(0, MAX_NOTE_LENGTH) }),
  };
  if (input.request) {
    await ctx.db.patch(input.request._id, resolution);
    return;
  }
  await ctx.db.insert('withdrawalRequests', {
    userId: subscription.userId,
    billingSubscriptionId: subscription._id,
    planCode: subscription.planCode,
    requestedAt: input.noticeAt,
    source: input.source,
    ...resolution,
  });
}

/** When each session held under this purchase was held, oldest first (older rows without a plan link: by date). */
export function heldSessionDates(
  sessions: readonly Doc<'coachingSessionRequests'>[],
  subscription: Doc<'billingSubscriptions'>,
): number[] {
  return sessions
    .filter(
      (session) =>
        session.status === 'done' &&
        (session.subscriptionId
          ? session.subscriptionId === subscription._id
          : session.requestedAt >= subscription.createdAt),
    )
    .map((session) => session.completedAt ?? session.requestedAt)
    .sort((x, y) => x - y);
}

/** One account books a handful of sessions; 200 covers every plan it ever held. */
function sessionsOfUser(db: Db, userId: Id<'users'>) {
  return db
    .query('coachingSessionRequests')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(200);
}

/**
 * Sessions held under a purchase by `asOf` (the notice, else now capped at the
 * deadline), capped at what it included: only old-contract purchases (no
 * `contractVersion`, `includedSessionsFor`) can have any. Same count as the admin quote,
 * so the buyer and the admin see the same rule: 120 € off per session held.
 */
export async function heldSessionsOf(
  db: Db,
  subscription: Doc<'billingSubscriptions'>,
  { contractVersion, asOf }: { contractVersion: string | undefined; asOf: number },
): Promise<number> {
  const included = includedSessionsFor(subscription.planCode, contractVersion);
  if (included === 0) return 0;
  const dates = heldSessionDates(await sessionsOfUser(db, subscription.userId), subscription);
  return Math.min(dates.filter((at) => at <= asOf).length, included);
}

/**
 * "Desistir del contrato aquí" in Plan y facturación: the caller's paid Pro,
 * Elite or Follow-up purchase still inside its 14 days, with the deadline, or
 * the request already made for it. Null when the button does not apply.
 */
export const getMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const now = Date.now();
    const subscriptions = await ctx.db
      .query('billingSubscriptions')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(50);
    for (const subscription of subscriptions) {
      if (!isWithdrawalPlan(subscription.planCode) || !isStripePurchase(subscription)) continue;
      if (!isLive(subscription, now) || (await isGiftSubscription(ctx.db, subscription))) continue;
      const [{ deadline, contractVersion }, request] = await Promise.all([
        purchaseOf(ctx.db, subscription),
        withdrawalOf(ctx.db, subscription._id),
      ]);
      if (!request && now > deadline) continue;
      const sessionsHeld = await heldSessionsOf(ctx.db, subscription, {
        contractVersion,
        asOf: request?.requestedAt ?? Math.min(now, deadline),
      });
      return {
        subscriptionId: subscription._id,
        planCode: subscription.planCode,
        deadline,
        sessionsHeld,
        request: request ? { status: request.status, requestedAt: request.requestedAt } : null,
      };
    }
    return null;
  },
});

/**
 * Withdraw from the caller's own paid plan inside its 14 days: records the
 * request once per purchase (a repeat click returns the first one) and
 * schedules the acknowledgement email and the admin's notice. Access stays
 * until the admin refunds; the refund revokes it. A rejected request does not
 * count, so the buyer can ask again within the period.
 */
export const requestWithdrawal = mutation({
  args: {
    subscriptionId: v.id('billingSubscriptions'),
    locale: v.optional(purchaseConfirmationLocaleValidator),
    // Only `/api/billing/withdraw` may call it: it stops a Follow-up renewal in Stripe right after.
    bridgeSecret: v.string(),
  },
  handler: async (ctx, { subscriptionId, locale, bridgeSecret }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const now = Date.now();
    const subscription = await ctx.db.get(subscriptionId);
    if (
      !subscription ||
      subscription.userId !== userId ||
      !isWithdrawalPlan(subscription.planCode) ||
      !isStripePurchase(subscription) ||
      !isLive(subscription, now) ||
      (await isGiftSubscription(ctx.db, subscription))
    ) {
      throw new ConvexError('WITHDRAWAL_NOT_ALLOWED');
    }

    // The Stripe subscription whose renewal the route stops (Follow-up); null for one-off plans.
    const stopRenewal = subscription.stripeSubscriptionId ?? null;
    const existing = await withdrawalOf(ctx.db, subscriptionId);
    if (existing) {
      return {
        requestedAt: existing.requestedAt,
        alreadyRequested: true,
        stopRenewal,
        // The route clears it once Stripe accepts the stop on this click.
        renewalStopFailed: existing.renewalStopFailed ?? false,
      };
    }

    const purchase = await purchaseOf(ctx.db, subscription);
    if (now > purchase.deadline) throw new ConvexError('WITHDRAWAL_PERIOD_OVER');

    const requestId = await ctx.db.insert('withdrawalRequests', {
      userId,
      billingSubscriptionId: subscriptionId,
      planCode: subscription.planCode,
      requestedAt: now,
      status: 'received',
      source: 'in_app',
      locale: locale ?? toPurchaseConfirmationLocale(purchase.locale),
      ackStatus: 'scheduled',
      ackAttempts: 0,
    });
    await ctx.scheduler.runAfter(0, internal.withdrawalEmails.sendAck, { requestId });
    await ctx.scheduler.runAfter(0, internal.withdrawalEmails.notifyAdmin, { requestId });
    return { requestedAt: now, alreadyRequested: false, stopRenewal, renewalStopFailed: false };
  },
});

/**
 * `/api/billing/withdraw` could not stop a Follow-up renewal in Stripe
 * (`failed: true`), or a later click did (`failed: false`): flag or clear the
 * caller's own pending request, so the admin knows whether to stop it by hand.
 */
export const setRenewalStopFailed = mutation({
  args: { subscriptionId: v.id('billingSubscriptions'), failed: v.boolean(), bridgeSecret: v.string() },
  handler: async (ctx, { subscriptionId, failed, bridgeSecret }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const request = await withdrawalOf(ctx.db, subscriptionId);
    if (!request || request.userId !== userId || request.status !== 'received') {
      throw new ConvexError('WITHDRAWAL_NOT_ALLOWED');
    }
    await ctx.db.patch(request._id, { renewalStopFailed: failed });
    return null;
  },
});

/**
 * The Stripe webhook saw a refund (full or partial, from the admin flow or
 * the Stripe Dashboard) of a purchase with a pending withdrawal: mark it
 * refunded (`refundSource: 'stripe'`) and end the plan, as any withdrawal
 * refund does. Bridge-gated: only `/api/billing/webhook` calls it. Nothing
 * changes without a pending request.
 */
export const recordStripeRefund = mutation({
  args: {
    bridgeSecret: v.string(),
    stripeCheckoutSessionId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    /** `charge.amount_refunded`: everything refunded on the charge so far, in cents. */
    amountRefundedCents: v.number(),
    refundId: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { bridgeSecret, stripeCheckoutSessionId, stripeSubscriptionId, amountRefundedCents, refundId },
  ) => {
    requireBridgeSecret(bridgeSecret);
    const subscription =
      (stripeCheckoutSessionId
        ? await ctx.db
            .query('billingSubscriptions')
            .withIndex('by_checkoutSessionId', (q) => q.eq('stripeCheckoutSessionId', stripeCheckoutSessionId))
            .first()
        : null) ??
      (stripeSubscriptionId
        ? await ctx.db
            .query('billingSubscriptions')
            .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', stripeSubscriptionId))
            .first()
        : null);
    const nothing = { marked: false, endPlan: false, stripeSubscriptionId: null };
    if (!subscription) return nothing;
    const stripeSubscription = subscription.stripeSubscriptionId ?? null;
    const request = await withdrawalOf(ctx.db, subscription._id);
    if (!request) return { ...nothing, stripeSubscriptionId: stripeSubscription };

    const now = Date.now();
    const marked = request.status === 'received';
    if (marked) {
      await ctx.db.patch(request._id, {
        status: 'refunded',
        refundSource: 'stripe',
        refundAmountCents: amountRefundedCents,
        ...(refundId && { refundId }),
        resolvedAt: now,
      });
    }
    // A refunded withdrawal ends the plan: also on a Stripe retry of the same
    // event, so the caller cancels a Follow-up subscription (idempotent) even
    // if an earlier delivery failed after this mutation.
    await endPlan(ctx.db, subscription, now);
    return { marked, endPlan: true, stripeSubscriptionId: stripeSubscription };
  },
});

/** Start one acknowledgement attempt: what the email needs, read now, or null when nothing is pending. */
export const claimAck = internalMutation({
  args: { requestId: v.id('withdrawalRequests') },
  handler: async (ctx, { requestId }) => {
    const row = await ctx.db.get(requestId);
    if (!row || row.ackStatus !== 'scheduled' || !isWithdrawalPlan(row.planCode)) return null;
    const attempt = (row.ackAttempts ?? 0) + 1;
    await ctx.db.patch(requestId, { ackAttempts: attempt });
    const [user, subscription] = await Promise.all([ctx.db.get(row.userId), ctx.db.get(row.billingSubscriptionId)]);
    return {
      attempt,
      email: user?.email,
      name: user?.name,
      planCode: row.planCode,
      sessionsHeld: subscription
        ? await heldSessionsOf(ctx.db, subscription, {
            contractVersion: (await purchaseOf(ctx.db, subscription)).contractVersion,
            asOf: row.requestedAt,
          })
        : 0,
      locale: row.locale ?? 'es',
      requestedAt: row.requestedAt,
    };
  },
});

/** Outcome of one attempt, as `purchaseConfirmations.recordDelivery`: retry with backoff, else final. */
export const recordAck = internalMutation({
  args: {
    requestId: v.id('withdrawalRequests'),
    attempt: v.number(),
    status: v.union(v.literal('sent'), v.literal('failed'), v.literal('unconfirmed'), v.literal('skipped')),
    retryable: v.boolean(),
    providerId: v.optional(v.string()),
  },
  handler: async (ctx, { requestId, attempt, status, retryable, providerId }) => {
    const row = await ctx.db.get(requestId);
    if (!row || row.ackStatus !== 'scheduled' || row.ackAttempts !== attempt) return { retrying: false };
    if (retryable && status !== 'sent' && attempt < PURCHASE_CONFIRMATION_MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(
        PURCHASE_CONFIRMATION_RETRY_DELAYS_MS[attempt - 1],
        internal.withdrawalEmails.sendAck,
        {
          requestId,
        },
      );
      return { retrying: true };
    }
    await ctx.db.patch(requestId, {
      ackStatus: status,
      ...(status === 'sent' && { ackSentAt: Date.now(), ...(providerId && { ackProviderId: providerId }) }),
    });
    return { retrying: false };
  },
});

/** What the admin's notice says; null when the row is gone or not a plan with the right. */
export const adminNoticeContext = internalQuery({
  args: { requestId: v.id('withdrawalRequests') },
  handler: async (ctx, { requestId }) => {
    const row = await ctx.db.get(requestId);
    if (!row || row.adminNotifiedAt || !isWithdrawalPlan(row.planCode)) return null;
    const user = await ctx.db.get(row.userId);
    return { planCode: row.planCode, requestedAt: row.requestedAt, userEmail: user?.email, userName: user?.name };
  },
});

export const markAdminNotified = internalMutation({
  args: { requestId: v.id('withdrawalRequests'), at: v.number() },
  handler: async (ctx, { requestId, at }) => {
    await ctx.db.patch(requestId, { adminNotifiedAt: at });
  },
});

/**
 * Admin user detail: the account's withdrawal requests, and for each live
 * Pro, Elite or Follow-up purchase the suggested refund (120 € off per session held) counted at
 * the notice (or now, when none was recorded yet), the sessions held and
 * whether a refund is still allowed. Admin only.
 */
export const adminListForUser = query({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [rows, subscriptions, sessions] = await Promise.all([
      ctx.db
        .query('withdrawalRequests')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .order('desc')
        .take(50),
      ctx.db
        .query('billingSubscriptions')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .order('desc')
        .take(50),
      sessionsOfUser(ctx.db, userId),
    ]);

    const quotes = [];
    for (const subscription of subscriptions) {
      if (!isWithdrawalPlan(subscription.planCode) || !isLive(subscription, now)) continue;
      const purchase = await purchaseOf(ctx.db, subscription);
      const request =
        rows.find((row) => row.billingSubscriptionId === subscription._id && row.status !== 'rejected') ?? null;
      const noticeAt = request?.requestedAt ?? null;
      // When each session was held, so the admin view can count them as of an email notice's date.
      const sessionDates = heldSessionDates(sessions, subscription);
      const asOf = noticeAt ?? Math.min(now, purchase.deadline);
      const quote = suggestWithdrawalRefund({
        planCode: subscription.planCode,
        contractVersion: purchase.contractVersion,
        pricePaidCents: purchase.pricePaidCents ?? 0,
        sessionsHeld: sessionDates.filter((at) => at <= asOf).length,
      });
      const refundBy = noticeAt === null ? null : noticeAt + REFUND_AFTER_NOTICE_MS;
      // Without a request the notice can still come by email up to the deadline,
      // and be refunded until 14 days after it.
      const refundable =
        request?.status === 'refunded'
          ? false
          : noticeAt === null || refundBy === null
            ? now <= purchase.deadline + REFUND_AFTER_NOTICE_MS
            : noticeAt <= purchase.deadline && now <= refundBy;
      quotes.push({
        subscriptionId: subscription._id,
        planCode: subscription.planCode,
        ...quote,
        sessionDates,
        currency: purchase.currency,
        purchasedAt: purchase.purchasedAt,
        withdrawalDeadline: purchase.deadline,
        noticeAt,
        refundBy,
        refundable,
      });
    }

    return {
      requests: rows.map((row) => ({
        _id: row._id,
        billingSubscriptionId: row.billingSubscriptionId,
        planCode: row.planCode,
        requestedAt: row.requestedAt,
        status: row.status,
        source: row.source,
        note: row.note,
        refundAmountCents: row.refundAmountCents,
        resolvedAt: row.resolvedAt,
        ackStatus: row.ackStatus,
        renewalStopFailed: row.renewalStopFailed ?? false,
      })),
      quotes,
    };
  },
});

/** Turn down a pending request (a duplicate, a notice for another purchase), with a note. Admin only. */
export const adminReject = mutation({
  args: { requestId: v.id('withdrawalRequests'), note: v.optional(v.string()) },
  handler: async (ctx, { requestId, note }) => {
    const adminId = await requireAdmin(ctx);
    const row = await ctx.db.get(requestId);
    if (!row) throw new Error('Withdrawal request not found');
    if (row.status !== 'received') throw new Error(`Withdrawal request is already ${row.status}`);
    await ctx.db.patch(requestId, {
      status: 'rejected',
      resolvedAt: Date.now(),
      resolvedBy: adminId,
      ...(note?.trim() && { note: note.trim().slice(0, MAX_NOTE_LENGTH) }),
    });
    return { success: true };
  },
});
