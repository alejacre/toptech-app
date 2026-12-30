import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { getAuthUserId } from './auth';
import {
  getFeatureUsageCount,
  resolveFeatureLimitWithAdminOverride,
  FEATURE_KEYS,
  freeEntitlements,
  limitByFeature,
  loadBillingAccount,
  type BillingAccount,
  type BillingStatus,
  resolveSubscriptionExpiresAt,
  getEffectiveStatus,
  isLive,
  pausedFor,
  restoredFrom,
  revokeSubscription,
  snapshotOf,
  type PaidPlanCode,
  accountFreeAllowanceExclusions,
} from './lib/billingHelpers';
import type { FeatureKey } from '../src/lib/constants/plan-limits';
import { isOneOffPlanCode, planOf, planRank } from '../src/lib/constants/plans';
import {
  paidPlanCodeValidator,
  billingStatusValidator,
  disputeActionValidator,
  purchaseConfirmationArgValidator,
  type DisputeAction,
} from './lib/validators';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { summarizeStripePayload } from './lib/billingEventSummary';
import { recordPurchaseOnce } from './lib/funnel';
import { schedulePurchaseConfirmationOnce } from './purchaseConfirmations';
import {
  clipSecondsToAccessEnd,
  getPlanVoiceUsedSeconds,
  VOICE_MIN_RESERVATION_SECONDS,
  voiceWindowStart,
} from './lib/voiceQuota';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx, MutationCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';

async function resolveCurrentEntitlements(ctx: QueryCtx, userId: Id<'users'>) {
  const account = await loadBillingAccount(ctx.db, userId);
  const { userLimits, entitlements } = account;
  const remainingByFeature = await calculateRemainingUsage(ctx, userId, account);

  return {
    isAuthenticated: true,
    ...entitlements,
    remainingByFeature,
    limitByFeature: limitByFeature(account),
    blocked: userLimits?.isBlocked ?? false,
    blockedReason: userLimits?.blockedReason,
  };
}

/** Signed out: the Free plan with nothing used yet. */
function unauthenticatedEntitlements() {
  const free = freeEntitlements();
  const limits = Object.fromEntries(
    FEATURE_KEYS.map((feature) => [feature, free.perFeatureLimits?.[feature] ?? free.featureLimit]),
  ) as Record<FeatureKey, number | null>;
  return {
    isAuthenticated: false,
    ...free,
    limitByFeature: limits,
    remainingByFeature: { ...limits },
  };
}

async function calculateRemainingUsage(
  ctx: QueryCtx,
  userId: Id<'users'>,
  account: BillingAccount,
): Promise<Record<FeatureKey, number | null>> {
  const { userLimits, entitlements } = account;
  const remaining = Object.fromEntries(FEATURE_KEYS.map((feature) => [feature, null])) as Record<
    FeatureKey,
    number | null
  >;

  // Unlimited window (admin / tester) or an allowlisted email = no per-feature
  // cap (the server only applies the internal ceiling, see getFeatureUsageState
  // and resolveVoiceQuota). Surface null for every feature so the UI shows
  // "unlimited" instead of a misleading finite counter.
  if (entitlements.usageWindow === 'unlimited' || account.allowlisted) {
    return remaining;
  }

  const now = Date.now();
  // Read once for all eight counts: talk-pass windows the Free allowance skips.
  const exclusions = await accountFreeAllowanceExclusions(ctx.db, userId, account, now);

  await Promise.all(
    FEATURE_KEYS.map(async (feature) => {
      const limit = resolveFeatureLimitWithAdminOverride(entitlements, userLimits, feature);

      if (!Number.isFinite(limit)) {
        remaining[feature] = null;
        return;
      }

      if (feature === 'mockInterview') {
        // Voice interview: the limit is minutes and usage is call seconds.
        const since = voiceWindowStart(entitlements, now);
        const usedSeconds = await getPlanVoiceUsedSeconds(ctx.db, userId, entitlements, since, now, exclusions);
        // A talk pass also stops at its end, as the call reservation does.
        const remainingSeconds = clipSecondsToAccessEnd(limit * 60 - usedSeconds, entitlements, now);
        // Too little left to start a call (reserve refuses it) shows as none.
        remaining[feature] = remainingSeconds < VOICE_MIN_RESERVATION_SECONDS ? 0 : Math.floor(remainingSeconds / 60);
        return;
      }

      const used = await getFeatureUsageCount(
        ctx.db,
        userId,
        feature,
        entitlements.usageWindow,
        now,
        entitlements.subscriptionStartAt,
        limit,
        exclusions,
      );

      remaining[feature] = Math.max(0, limit - used);
    }),
  );

  return remaining;
}

export const getMyEntitlements = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return unauthenticatedEntitlements();
    return resolveCurrentEntitlements(ctx, userId);
  },
});

export const getMyBillingProfile = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const user = await ctx.db.get(userId);
    if (!user) return null;

    const customer = await ctx.db
      .query('stripeCustomers')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    const subscriptions = await ctx.db
      .query('billingSubscriptions')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);

    const entitlements = await resolveCurrentEntitlements(ctx, userId);

    return {
      email: user.email,
      stripeCustomerId: customer?.stripeCustomerId,
      entitlements,
      subscriptions,
      // A Pro or Elite purchase (not the legacy one-off) whose days are over.
      hasExpiredPremium: subscriptions.some(
        (s) =>
          isOneOffPlanCode(s.planCode) && !planOf(s.planCode)?.legacyOf && !!s.expiresAt && s.expiresAt <= Date.now(),
      ),
    };
  },
});

export const upsertCustomerForCurrentUser = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    stripeCustomerId: v.string(),
  },
  handler: async (ctx, { bridgeSecret, stripeCustomerId }) => {
    requireBridgeSecret(bridgeSecret);

    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Not authenticated');

    const user = await ctx.db.get(userId);
    if (!user) throw new Error('User not found');

    await linkStripeCustomer(ctx, user, stripeCustomerId, Date.now());
    return { stripeCustomerId, userId };
  },
});

/**
 * The one rule for the user <-> Stripe customer mapping: a customer id never
 * moves to another user (that throws); the row that holds it is refreshed;
 * otherwise the user's row points to it, or a new row is created.
 */
async function linkStripeCustomer(ctx: MutationCtx, user: Doc<'users'>, stripeCustomerId: string, now: number) {
  const byCustomer = await ctx.db
    .query('stripeCustomers')
    .withIndex('by_stripeCustomerId', (q) => q.eq('stripeCustomerId', stripeCustomerId))
    .first();
  if (byCustomer && byCustomer.userId !== user._id) {
    throw new Error('Stripe customer is already associated with another user');
  }
  const existing =
    byCustomer ??
    (await ctx.db
      .query('stripeCustomers')
      .withIndex('by_user', (q) => q.eq('userId', user._id))
      .first());
  const customerData = { userId: user._id, email: user.email, stripeCustomerId, updatedAt: now };
  if (existing) await ctx.db.patch(existing._id, customerData);
  else await ctx.db.insert('stripeCustomers', { ...customerData, createdAt: now });
}

export const getMyStripeCustomer = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    return await ctx.db
      .query('stripeCustomers')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
  },
});

export const getCheckoutEligibility = query({
  args: { planCode: paidPlanCodeValidator },
  handler: async (ctx, { planCode }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Not authenticated');
    const now = Date.now();

    const [subscriptions, priorVoucher] = await Promise.all([
      ctx.db
        .query('billingSubscriptions')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      ctx.db
        .query('voucherRedemptions')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    ]);
    const activeSubscriptions = subscriptions.filter((subscription) => isLive(subscription, now));
    // A plan of the same or a lower tier than an active one (another Pro
    // while a Pro is active, Pro under Elite, the follow-up plan under Pro or
    // Elite) would be charged for nothing: the higher plan wins the
    // entitlement priority. Upgrading to a higher tier stays allowed.
    const blocking = activeSubscriptions.find(
      (subscription) => subscription.planCode === planCode || planRank(planCode) <= planRank(subscription.planCode),
    );

    return {
      allowed: !blocking,
      activePlanCode: (blocking ?? activeSubscriptions[0])?.planCode,
      allowPromotionCodes: priorVoucher === null,
    };
  },
});

export const hasActiveSubscriptionForSession = query({
  args: { stripeCheckoutSessionId: v.string() },
  handler: async (ctx, { stripeCheckoutSessionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const sub = await ctx.db
      .query('billingSubscriptions')
      .withIndex('by_checkoutSessionId', (q) => q.eq('stripeCheckoutSessionId', stripeCheckoutSessionId))
      .first();
    return !!sub && sub.userId === userId && sub.status === 'active';
  },
});

export const processStripeWebhook = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    stripeEventId: v.string(),
    type: v.string(),
    createdAt: v.number(),
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    stripeCheckoutSessionId: v.optional(v.string()),
    stripePaymentIntentId: v.optional(v.string()),
    stripeDisputeId: v.optional(v.string()),
    // Set by the webhook route only for real chargebacks (never inquiries).
    disputeAction: v.optional(disputeActionValidator),
    status: v.optional(billingStatusValidator),
    planCode: v.optional(paidPlanCodeValidator),
    currentPeriodStart: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    rawPayload: v.optional(v.string()),
    voucherRedemption: v.optional(
      v.object({
        amountDiscount: v.number(),
        currency: v.optional(v.string()),
        promotionCodeId: v.optional(v.string()),
      }),
    ),
    // Paid checkout of a one-off plan: what the confirmation email needs.
    purchaseConfirmation: v.optional(purchaseConfirmationArgValidator),
  },
  handler: async (ctx, args) => {
    // This is a public mutation reachable over the deployment URL, but writes
    // billing entitlements. The Stripe signature is verified in the Next.js
    // route; this shared-secret bridge (constant-time compare, fail closed)
    // ensures only that route can invoke it, so a client cannot forge an
    // entitlement grant.
    requireBridgeSecret(args.bridgeSecret);

    // Check for duplicate processing
    const existingEvent = await getExistingEvent(ctx, args.stripeEventId);
    if (existingEvent?.status === 'processed') {
      // A replay of a refused second voucher still reports it, so the route
      // retries the Stripe cancel that may have failed the first delivery.
      if (await isRejectedVoucherSession(ctx, args.stripeCheckoutSessionId)) {
        return { duplicate: true, status: 'processed' as const, voucherRejected: true };
      }
      return { duplicate: true, status: 'processed' as const };
    }

    const now = Date.now();
    const eventId = await ensureEventRecord(ctx, existingEvent, args, now);
    let overlapPrevented = false;

    try {
      const userId = await resolveUserId(ctx, args.stripeCustomerId);

      if (userId) {
        // The user was found through this customer id: keep its row's email current.
        const user = await ctx.db.get(userId);
        if (user && args.stripeCustomerId) await linkStripeCustomer(ctx, user, args.stripeCustomerId, now);
        // One full-discount voucher per account. Checkout already hides the
        // code field after one, but two sessions opened in parallel (Pro and
        // Elite, or two tabs) can each take a 100% code before either lands.
        if (await hasOtherConfirmedVoucher(ctx, userId, args.stripeCheckoutSessionId, args.voucherRedemption)) {
          await recordVoucherRedemption(ctx, userId, args, 'rejected', now);
          await cancelRowsForSubscription(ctx, args.stripeSubscriptionId, now);
          // Durable mark: a later subscription event (created, a renewal) for
          // this checkout or subscription must never grant the plan.
          await recordPaymentReversal(
            ctx,
            {
              stripeEventId: args.stripeEventId,
              stripeCheckoutSessionId: args.stripeCheckoutSessionId,
              stripeSubscriptionId: args.stripeSubscriptionId,
            },
            REVERSAL_MARK.voucherRejected,
            now,
          );
          await recordIntegrityEvent(
            ctx,
            args,
            'billing.integrity.repeat_full_voucher',
            `Refused a second full-discount voucher (${args.planCode ?? 'unknown'}) for user ${userId}; no plan granted`,
            now,
          );
          await markEventProcessed(ctx, eventId, now);
          return { duplicate: false, status: 'processed' as const, voucherRejected: true };
        }
        const syncResult = await syncBillingSubscription(ctx, userId, args, now, args.createdAt);
        overlapPrevented = syncResult.overlapPrevented;
        // Only a checkout this call granted counts (not a refunded, disputed,
        // paused, overlapping or out-of-order one), once per checkout session.
        if (args.stripeCheckoutSessionId && syncResult.granted) {
          // Anonymous funnel counter (audit CONV-01). voucherRedemption is only
          // sent for a 100% discount (getFullDiscountRedemption).
          await recordPurchaseOnce(
            ctx,
            args.stripeCheckoutSessionId,
            args.voucherRedemption ? 'purchase_free' : 'purchase_completed',
          );
          // Durable-medium confirmation (TRLGDCU art. 98.7). A full-discount
          // voucher is a gift with nothing to refund and no session with Laura: none.
          if (args.purchaseConfirmation && args.planCode && !args.voucherRedemption) {
            await schedulePurchaseConfirmationOnce(ctx, {
              userId,
              stripeCheckoutSessionId: args.stripeCheckoutSessionId,
              planCode: args.planCode,
              confirmation: args.purchaseConfirmation,
            });
          }
        }
        await recordVoucherRedemption(ctx, userId, args, syncResult.overlapPrevented ? 'superseded' : 'confirmed', now);
        if (syncResult.overlapPrevented) {
          await recordPreventedOverlap(ctx, args, userId, syncResult.existingSubscriptionId, now);
        }
      } else if (args.stripeCustomerId) {
        const errMsg = `stripeCustomer not found for ID: ${args.stripeCustomerId}`;
        console.error(`[billing] ${errMsg}`);
        await markEventFailed(ctx, eventId, new Error(errMsg));
        return { duplicate: false, status: 'failed' as const };
      } else {
        const errMsg = `No userId resolvable and no stripeCustomerId for event ${args.stripeEventId}`;
        console.error(`[billing] ${errMsg}`);
        await markEventFailed(ctx, eventId, new Error(errMsg));
        return { duplicate: false, status: 'failed' as const };
      }

      await markEventProcessed(ctx, eventId, now);
      return overlapPrevented
        ? { duplicate: false, status: 'processed' as const, overlapPrevented: true }
        : { duplicate: false, status: 'processed' as const };
    } catch (error) {
      // Rethrow so every partial write rolls back. The rollback also drops the
      // failed status, so the routes record it with recordStripeEventFailure.
      await markEventFailed(ctx, eventId, error);
      throw error;
    }
  },
});

/**
 * Route only (bridge): keep a failed-event record after processStripeWebhook
 * threw, since its own failed status rolled back with the rest of its writes.
 * Never touches a processed event, so a failure after a successful write (a
 * Stripe cancel) cannot make Stripe's retry reprocess it. The raw body is kept
 * while failed, like any failed event (retention.sweep clears it at 30 days).
 */
export const recordStripeEventFailure = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    stripeEventId: v.string(),
    type: v.string(),
    createdAt: v.number(),
    rawPayload: v.optional(v.string()),
    error: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);
    const now = Date.now();
    const error = args.error.slice(0, 500);
    const existing = await getExistingEvent(ctx, args.stripeEventId);
    if (existing?.status === 'processed') return null;
    if (existing) {
      // An event the webhook already failed keeps its specific reason; this
      // generic route-level error only fills in what is missing.
      const keepError = existing.status === 'failed' && Boolean(existing.error);
      await ctx.db.patch(existing._id, {
        status: 'failed',
        ...(!keepError && { error }),
        processedAt: keepError ? existing.processedAt : now,
        ...(args.rawPayload && !existing.rawPayload && { rawPayload: args.rawPayload }),
        ...(args.rawPayload && !existing.summary && { summary: summarizeStripePayload(args.rawPayload) }),
      });
      return null;
    }
    await ctx.db.insert('billingEvents', {
      stripeEventId: args.stripeEventId,
      type: args.type,
      status: 'failed',
      rawPayload: args.rawPayload,
      summary: summarizeStripePayload(args.rawPayload),
      error,
      createdAt: args.createdAt,
      processedAt: now,
    });
    return null;
  },
});

async function isRejectedVoucherSession(ctx: MutationCtx, stripeCheckoutSessionId: string | undefined) {
  if (!stripeCheckoutSessionId) return false;
  const redemption = await ctx.db
    .query('voucherRedemptions')
    .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', stripeCheckoutSessionId))
    .first();
  return redemption?.status === 'rejected';
}

async function getExistingEvent(ctx: MutationCtx, stripeEventId: string) {
  return ctx.db
    .query('billingEvents')
    .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', stripeEventId))
    .first();
}

async function ensureEventRecord(
  ctx: MutationCtx,
  existingEvent: Doc<'billingEvents'> | null,
  args: { stripeEventId: string; type: string; createdAt: number; rawPayload?: string },
  now: number,
) {
  if (existingEvent) {
    // A retry of an event first recorded without a summary: add it now.
    if (args.rawPayload && !existingEvent.summary) {
      await ctx.db.patch(existingEvent._id, { summary: summarizeStripePayload(args.rawPayload) });
    }
    return existingEvent._id;
  }

  return ctx.db.insert('billingEvents', {
    stripeEventId: args.stripeEventId,
    type: args.type,
    status: 'processing',
    rawPayload: args.rawPayload,
    summary: summarizeStripePayload(args.rawPayload),
    createdAt: args.createdAt,
    processedAt: now,
  });
}

async function resolveUserId(ctx: MutationCtx, stripeCustomerId?: string): Promise<Id<'users'> | undefined> {
  if (!stripeCustomerId) return undefined;

  const customer = await ctx.db
    .query('stripeCustomers')
    .withIndex('by_stripeCustomerId', (q) => q.eq('stripeCustomerId', stripeCustomerId))
    .first();

  return customer?.userId;
}

/** A Stripe event as `syncBillingSubscription` reads it (the mutation's args). */
interface SubscriptionEvent {
  type?: string;
  planCode?: string;
  status?: BillingStatus;
  stripeSubscriptionId?: string;
  stripeCheckoutSessionId?: string;
  stripePaymentIntentId?: string;
  stripeDisputeId?: string;
  disputeAction?: DisputeAction;
  stripeCustomerId?: string;
  stripeEventId: string;
  currentPeriodStart?: number;
  currentPeriodEnd?: number;
  cancelAtPeriodEnd?: boolean;
}

type SubscriptionFields = Partial<Omit<Doc<'billingSubscriptions'>, '_id' | '_creationTime' | 'createdAt'>>;

/**
 * What one Stripe event does to the row it is about, decided without the
 * database: `write` patches the row (or inserts it, with `createdAt`), `pause`
 * writes and also consumes the open-dispute mark, `refundMark` records a
 * refund of a payment with no row yet, `overlap` refuses a second live
 * one-off, `skip` changes nothing, `fail` rejects the event (Stripe retries).
 */
export type SubscriptionDecision =
  | { kind: 'write'; fields: SubscriptionFields; granted: boolean }
  | { kind: 'pause'; fields: SubscriptionFields }
  | { kind: 'refundMark' }
  | { kind: 'overlap'; existingSubscriptionId: Id<'billingSubscriptions'> }
  | { kind: 'skip'; warning?: string }
  | { kind: 'fail'; message: string };

/**
 * The subscription state an event leads to (disputes are applied apart, see
 * `applyDisputeAction`). `mark` is the reversal recorded for the payment, read
 * only for events that do not cancel. Rules, in order: an event older than
 * the row's last one (or a same-second one reviving a canceled row) is
 * skipped; a row paused by a chargeback only updates what a won dispute
 * restores; an event that names no plan applies to the row's plan, and with
 * no row it records a refund that came before its checkout; a payment already reversed grants
 * nothing (an open dispute stores the plan paused); a second live one-off is
 * an overlap; anything else writes the plan.
 */
export function nextSubscriptionState(
  row: Doc<'billingSubscriptions'> | null,
  event: SubscriptionEvent,
  mark: { type: string; stripeDisputeId?: string } | null,
  { userId, now, eventCreatedAt }: { userId: Id<'users'>; now: number; eventCreatedAt: number },
): SubscriptionDecision {
  // Stripe timestamps are whole seconds, so a same-second pair is unordered:
  // never let one move a canceled plan back to a live status.
  const sameSecondReactivation =
    row?.status === 'canceled' &&
    event.status !== undefined &&
    event.status !== 'canceled' &&
    eventCreatedAt === row.lastStripeEventAt;
  if (row?.lastStripeEventAt !== undefined && (eventCreatedAt < row.lastStripeEventAt || sameSecondReactivation)) {
    return { kind: 'skip', warning: 'Skipping out-of-order Stripe event' };
  }

  const planCode = (event.planCode ?? row?.planCode) as PaidPlanCode | undefined;
  const stamp = { lastStripeEventAt: eventCreatedAt, updatedAt: now };

  if (row?.disputeHold && planCode) {
    // Access stays paused while the chargeback is open. Later Stripe state
    // (a renewal, a cancellation) updates what a won dispute restores.
    const hold = row.disputeHold;
    const next = event.planCode
      ? buildSubscriptionData(userId, planCode, event, now, eventCreatedAt)
      : {
          status: (event.status ?? hold.status) as Exclude<BillingStatus, 'none'>,
          expiresAt: hold.expiresAt,
          currentPeriodStart: event.currentPeriodStart ?? hold.currentPeriodStart,
          currentPeriodEnd: event.currentPeriodEnd ?? hold.currentPeriodEnd,
          cancelAtPeriodEnd: event.cancelAtPeriodEnd ?? hold.cancelAtPeriodEnd,
        };
    return { kind: 'write', fields: { disputeHold: { ...hold, ...snapshotOf(next) }, ...stamp }, granted: false };
  }

  // No plan named and no row to take it from (a row always has one).
  if (!planCode) {
    // A refund for a payment that never granted a plan: a duplicate checkout
    // stopped by the overlap guard, or a refund that Stripe delivered before
    // the checkout. Nothing to revoke now; the mark stops the late checkout.
    if (event.type === REVERSAL_MARK.refunded) return { kind: 'refundMark' };
    // A subscription whose price maps to no plan and that no row knows (e.g. a
    // legacy price never sold through this app): a retry cannot resolve it,
    // so acknowledge instead of failing the delivery forever.
    if (event.type?.startsWith('customer.subscription.')) {
      return { kind: 'skip', warning: 'Subscription event matches no plan or row; ignored' };
    }
    return {
      kind: 'fail',
      message:
        `syncBillingSubscription: no planCode and no existing subscription. ` +
        `stripeSubscriptionId=${event.stripeSubscriptionId}, stripeCustomerId=${event.stripeCustomerId}`,
    };
  }

  const granted = buildSubscriptionData(userId, planCode, event, now, eventCreatedAt);
  if (event.status !== 'canceled' && mark) {
    // The chargeback is still open: store the plan paused, so a won dispute
    // restores it and a lost one leaves it revoked.
    if (isPendingDisputeMark(mark.type)) {
      return { kind: 'pause', fields: { ...granted, ...pausedFor(granted, mark.stripeDisputeId, now) } };
    }
    return { kind: 'skip', warning: 'Payment already refunded or disputed; no plan granted' };
  }

  const distinctCheckout =
    event.stripeCheckoutSessionId !== undefined && event.stripeCheckoutSessionId !== row?.stripeCheckoutSessionId;
  if (row && isOneOffPlanCode(planCode) && isLive(row, now) && distinctCheckout) {
    // The checkout route should prevent this state. If a second verified
    // Stripe session still arrives, the original entitlement stays unchanged.
    return { kind: 'overlap', existingSubscriptionId: row._id };
  }

  // verify-session, the webhook and Stripe retries all process the same
  // purchase: its one-off expiry is set once and never moved later.
  const samePurchase =
    row?.stripeCheckoutSessionId !== undefined && row.stripeCheckoutSessionId === event.stripeCheckoutSessionId;
  if (samePurchase && isOneOffPlanCode(planCode) && row.expiresAt !== undefined) {
    granted.expiresAt = Math.min(row.expiresAt, granted.expiresAt ?? Infinity);
    granted.currentPeriodEnd = granted.expiresAt;
  }

  // An event only overwrites what it carries: a payment failure or a
  // subscription update must not erase the stored period end (recurring
  // expiry depends on it) or the checkout session the row came from.
  return { kind: 'write', fields: row ? carried(granted) : granted, granted: event.status === 'active' };
}

function carried<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}

/** Apply one non-voucher Stripe event to the user's subscription rows. */
async function syncBillingSubscription(
  ctx: MutationCtx,
  userId: Id<'users'>,
  event: SubscriptionEvent,
  now: number,
  eventCreatedAt: number,
): Promise<
  | { overlapPrevented: false; granted: boolean }
  | { overlapPrevented: true; granted: false; existingSubscriptionId: Id<'billingSubscriptions'> }
> {
  const row = await findExistingSubscription(ctx, { ...event, userId }, now);
  const nothing = { overlapPrevented: false as const, granted: false };

  // Dispute events are not subscription snapshots, so the ordering rule must
  // not drop them: a pause created before the last renewal still applies. A
  // chargeback without an explicit action (an event replayed from before the
  // dispute policy) pauses, the safe default.
  const disputeAction = event.disputeAction ?? (event.type === 'charge.dispute.created' ? 'pause' : undefined);
  if (disputeAction) {
    await applyDisputeAction(ctx, row, { ...event, disputeAction }, now);
    return nothing;
  }

  const mark = event.status !== 'canceled' ? await findPaymentReversal(ctx, event) : null;
  const decision = nextSubscriptionState(row, event, mark, { userId, now, eventCreatedAt });
  switch (decision.kind) {
    case 'skip':
      if (decision.warning) {
        console.warn(`[billing] ${decision.warning}`, {
          subscriptionId: row?._id,
          stripeSubscriptionId: event.stripeSubscriptionId,
          stripeCheckoutSessionId: event.stripeCheckoutSessionId,
          eventCreatedAt,
          lastStripeEventAt: row?.lastStripeEventAt,
        });
      }
      return nothing;
    case 'fail':
      throw new Error(decision.message);
    case 'refundMark':
      await recordPaymentReversal(ctx, event, REVERSAL_MARK.refunded, now);
      return nothing;
    case 'overlap':
      return {
        overlapPrevented: true as const,
        granted: false,
        existingSubscriptionId: decision.existingSubscriptionId,
      };
    case 'write':
    case 'pause': {
      if (row) await ctx.db.patch(row._id, decision.fields);
      else await ctx.db.insert('billingSubscriptions', { ...(decision.fields as SubscriptionRow), createdAt: now });
      if (decision.kind === 'pause' && mark) await ctx.db.delete(mark._id);
      return { overlapPrevented: false as const, granted: decision.kind === 'write' && decision.granted };
    }
  }
}

type SubscriptionRow = Omit<Doc<'billingSubscriptions'>, '_id' | '_creationTime' | 'createdAt'>;

/**
 * What a `billingPaymentReversals` row says about a payment (its `type`): any
 * mark refuses a later grant of that payment's plan; an open chargeback's
 * mark stores the plan paused instead, and a won dispute removes it.
 */
const REVERSAL_MARK = {
  refunded: 'charge.refunded',
  disputeOpened: 'charge.dispute.created',
  disputeUpdated: 'charge.dispute.updated',
  disputeLost: 'charge.dispute.lost',
  /** A refused second full-discount voucher: its checkout and subscription never grant a plan. */
  voucherRejected: 'voucher.rejected',
} as const;
type ReversalMark = (typeof REVERSAL_MARK)[keyof typeof REVERSAL_MARK];

function isPendingDisputeMark(type: string): boolean {
  return type === REVERSAL_MARK.disputeOpened || type === REVERSAL_MARK.disputeUpdated;
}

/**
 * Chargeback policy. pause: revoke access but keep the exact plan state;
 * restore (dispute won): put that state back; finalize (dispute lost): the
 * revoke becomes permanent. A dispute for a payment with no plan yet leaves a
 * reversal mark that a won dispute removes again.
 */
async function applyDisputeAction(
  ctx: MutationCtx,
  subscription: Doc<'billingSubscriptions'> | null,
  args: PaymentReversalKeys & {
    stripeEventId: string;
    type?: string;
    stripeDisputeId?: string;
    disputeAction: DisputeAction;
  },
  now: number,
) {
  if (!subscription) {
    if (args.disputeAction === 'pause') {
      const mark =
        args.type === REVERSAL_MARK.disputeUpdated ? REVERSAL_MARK.disputeUpdated : REVERSAL_MARK.disputeOpened;
      await recordPaymentReversal(ctx, args, mark, now);
    } else if (args.disputeAction === 'restore') await removeDisputeReversals(ctx, args);
    else await markDisputeLost(ctx, args, now);
    return;
  }

  const stamp = { updatedAt: now };
  if (args.disputeAction === 'pause') {
    if (subscription.disputeHold) return;
    await ctx.db.patch(subscription._id, { ...pausedFor(subscription, args.stripeDisputeId, now), ...stamp });
    return;
  }

  if (args.disputeAction === 'restore') {
    const hold = subscription.disputeHold;
    if (!hold) return; // Never paused, or already finalized as lost.
    await ctx.db.patch(subscription._id, { ...restoredFrom(hold), ...stamp });
    return;
  }

  await revokeSubscription(ctx.db, subscription, now);
}

/** A lost dispute for a payment with no plan yet: refuse that grant for good. */
async function markDisputeLost(
  ctx: MutationCtx,
  args: PaymentReversalKeys & { stripeEventId: string; stripeDisputeId?: string },
  now: number,
) {
  const mark = await findPaymentReversal(ctx, args);
  if (mark && isPendingDisputeMark(mark.type)) {
    await ctx.db.patch(mark._id, { type: REVERSAL_MARK.disputeLost });
    return;
  }
  if (!mark) await recordPaymentReversal(ctx, args, REVERSAL_MARK.disputeLost, now);
}

async function removeDisputeReversals(ctx: MutationCtx, keys: PaymentReversalKeys) {
  const marks = [
    ...(keys.stripeCheckoutSessionId
      ? await ctx.db
          .query('billingPaymentReversals')
          .withIndex('by_checkoutSessionId', (q) => q.eq('stripeCheckoutSessionId', keys.stripeCheckoutSessionId))
          .collect()
      : []),
    ...(keys.stripePaymentIntentId
      ? await ctx.db
          .query('billingPaymentReversals')
          .withIndex('by_paymentIntentId', (q) => q.eq('stripePaymentIntentId', keys.stripePaymentIntentId))
          .collect()
      : []),
    ...(keys.stripeSubscriptionId
      ? await ctx.db
          .query('billingPaymentReversals')
          .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', keys.stripeSubscriptionId))
          .collect()
      : []),
  ];
  const deleted = new Set<string>();
  for (const mark of marks) {
    // A refund mark stays: only the dispute's own mark is undone by a win.
    if (!isPendingDisputeMark(mark.type) || deleted.has(mark._id)) continue;
    deleted.add(mark._id);
    await ctx.db.delete(mark._id);
  }
}

type PaymentReversalKeys = {
  stripeCheckoutSessionId?: string;
  stripePaymentIntentId?: string;
  stripeSubscriptionId?: string;
};

async function recordPaymentReversal(
  ctx: MutationCtx,
  args: PaymentReversalKeys & { stripeEventId: string; stripeDisputeId?: string },
  mark: ReversalMark,
  now: number,
) {
  if (!args.stripeCheckoutSessionId && !args.stripePaymentIntentId && !args.stripeSubscriptionId) return;
  if (await findPaymentReversal(ctx, args)) return;
  await ctx.db.insert('billingPaymentReversals', {
    stripeEventId: args.stripeEventId,
    type: mark,
    stripeCheckoutSessionId: args.stripeCheckoutSessionId,
    stripePaymentIntentId: args.stripePaymentIntentId,
    stripeSubscriptionId: args.stripeSubscriptionId,
    stripeDisputeId: args.stripeDisputeId,
    createdAt: now,
  });
}

/** A refund or dispute already recorded for any id of this payment. */
async function findPaymentReversal(ctx: MutationCtx, keys: PaymentReversalKeys) {
  if (keys.stripeCheckoutSessionId) {
    const mark = await ctx.db
      .query('billingPaymentReversals')
      .withIndex('by_checkoutSessionId', (q) => q.eq('stripeCheckoutSessionId', keys.stripeCheckoutSessionId))
      .first();
    if (mark) return mark;
  }
  if (keys.stripePaymentIntentId) {
    const mark = await ctx.db
      .query('billingPaymentReversals')
      .withIndex('by_paymentIntentId', (q) => q.eq('stripePaymentIntentId', keys.stripePaymentIntentId))
      .first();
    if (mark) return mark;
  }
  if (keys.stripeSubscriptionId) {
    const mark = await ctx.db
      .query('billingPaymentReversals')
      .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', keys.stripeSubscriptionId))
      .first();
    if (mark) return mark;
  }
  return null;
}

/** The row an event is about: by Stripe subscription, else by checkout session, else a live one-off of the same plan. */
async function findExistingSubscription(
  ctx: MutationCtx,
  args: { stripeSubscriptionId?: string; stripeCheckoutSessionId?: string; userId?: Id<'users'>; planCode?: string },
  now: number,
) {
  if (args.stripeSubscriptionId) {
    const sub = await ctx.db
      .query('billingSubscriptions')
      .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', args.stripeSubscriptionId))
      .first();
    if (sub) return sub;
  }

  if (args.stripeCheckoutSessionId) {
    const sub = await ctx.db
      .query('billingSubscriptions')
      .withIndex('by_checkoutSessionId', (q) => q.eq('stripeCheckoutSessionId', args.stripeCheckoutSessionId))
      .first();
    if (sub) return sub;
  }

  // A one-off plan the user already holds live: a second checkout of it is
  // an overlap the caller refuses, never a second row.
  if (args.userId && args.planCode && isOneOffPlanCode(args.planCode)) {
    const { userId, planCode } = args;
    const recent = await ctx.db
      .query('billingSubscriptions')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);
    return recent.find((s) => s.planCode === planCode && isLive(s, now)) ?? null;
  }

  return null;
}

async function hasOtherConfirmedVoucher(
  ctx: MutationCtx,
  userId: Id<'users'>,
  stripeCheckoutSessionId: string | undefined,
  voucherRedemption: unknown,
): Promise<boolean> {
  if (!voucherRedemption || !stripeCheckoutSessionId) return false;
  const redemptions = await ctx.db
    .query('voucherRedemptions')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  // A superseded voucher was still a full-discount checkout the account used.
  return redemptions.some(
    (row) => row.status !== 'rejected' && row.stripeCheckoutSessionId !== stripeCheckoutSessionId,
  );
}

/**
 * A refused follow-up checkout still created a Stripe subscription, and its
 * customer.subscription.created event usually lands first and grants the row.
 * Cancel that row here; the caller also cancels the Stripe subscription so it
 * never renews and its final deleted event agrees.
 */
async function cancelRowsForSubscription(ctx: MutationCtx, stripeSubscriptionId: string | undefined, now: number) {
  if (!stripeSubscriptionId) return;
  const rows = await ctx.db
    .query('billingSubscriptions')
    .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', stripeSubscriptionId))
    .collect();
  for (const row of rows) await revokeSubscription(ctx.db, row, now);
}

async function recordVoucherRedemption(
  ctx: MutationCtx,
  userId: Id<'users'>,
  args: {
    stripeEventId: string;
    stripeCheckoutSessionId?: string;
    planCode?: PaidPlanCode;
    voucherRedemption?: { amountDiscount: number; currency?: string; promotionCodeId?: string };
    createdAt: number;
  },
  status: 'confirmed' | 'superseded' | 'rejected',
  now: number,
) {
  if (!args.voucherRedemption || !args.stripeCheckoutSessionId || !args.planCode) return;

  const existing = await ctx.db
    .query('voucherRedemptions')
    .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', args.stripeCheckoutSessionId!))
    .first();
  if (existing) return;

  await ctx.db.insert('voucherRedemptions', {
    userId,
    planCode: args.planCode,
    stripeEventId: args.stripeEventId,
    stripeCheckoutSessionId: args.stripeCheckoutSessionId,
    promotionCodeId: args.voucherRedemption.promotionCodeId,
    amountDiscount: args.voucherRedemption.amountDiscount,
    currency: args.voucherRedemption.currency,
    status,
    redeemedAt: args.createdAt || now,
    ...(status !== 'confirmed' && { resolvedAt: now }),
  });
}

async function recordPreventedOverlap(
  ctx: MutationCtx,
  args: { stripeEventId: string; planCode?: PaidPlanCode },
  userId: Id<'users'>,
  existingSubscriptionId: Id<'billingSubscriptions'> | undefined,
  now: number,
) {
  await recordIntegrityEvent(
    ctx,
    args,
    'billing.integrity.duplicate_active_plan',
    `Prevented overlapping ${args.planCode ?? 'unknown'} entitlement for user ${userId}; kept ${existingSubscriptionId ?? 'unknown'}`,
    now,
  );
}

const INTEGRITY_EVENT_TYPES = [
  'billing.integrity.duplicate_active_plan',
  'billing.integrity.repeat_full_voucher',
] as const;

async function recordIntegrityEvent(
  ctx: MutationCtx,
  args: { stripeEventId: string },
  type: (typeof INTEGRITY_EVENT_TYPES)[number],
  error: string,
  now: number,
) {
  await ctx.db.insert('billingEvents', {
    stripeEventId: `integrity:${args.stripeEventId}`,
    type,
    status: 'processed',
    error,
    createdAt: now,
    processedAt: now,
  });
}

export const getIntegrityDigestData = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    // Only live subscriptions and confirmed vouchers can be reported, so read
    // those through their indexes instead of scanning both tables.
    const [liveByStatus, voucherRedemptions, ...preventedByType] = await Promise.all([
      Promise.all(
        (['active', 'trialing'] as const).map((status) =>
          ctx.db
            .query('billingSubscriptions')
            .withIndex('by_status', (q) => q.eq('status', status))
            .collect(),
        ),
      ),
      ctx.db
        .query('voucherRedemptions')
        .withIndex('by_status', (q) => q.eq('status', 'confirmed'))
        .collect(),
      ...INTEGRITY_EVENT_TYPES.map((type) =>
        ctx.db
          .query('billingEvents')
          .withIndex('by_type_createdAt', (q) => q.eq('type', type).gte('createdAt', oneDayAgo))
          .collect(),
      ),
    ]);
    const preventedEvents = preventedByType.flat();
    const subscriptions = liveByStatus.flat();

    const activeGroups = new Map<string, Doc<'billingSubscriptions'>[]>();
    for (const subscription of subscriptions.filter((row) => isLive(row, now))) {
      const key = `${subscription.userId}:${subscription.planCode}`;
      const rows = activeGroups.get(key) ?? [];
      rows.push(subscription);
      activeGroups.set(key, rows);
    }
    const overlaps = [...activeGroups.values()].filter((rows) => rows.length > 1);

    const confirmedVoucherCounts = new Map<string, number>();
    for (const redemption of voucherRedemptions) {
      const key = String(redemption.userId);
      confirmedVoucherCounts.set(key, (confirmedVoucherCounts.get(key) ?? 0) + 1);
    }
    const duplicateVoucherUsers = [...confirmedVoucherCounts.entries()].filter(([, count]) => count > 1);

    const samples = [
      ...overlaps
        .slice(0, 3)
        .map((rows) => `Overlapping ${rows[0].planCode} entitlements for user ${rows[0].userId} (${rows.length})`),
      ...duplicateVoucherUsers
        .slice(0, 3)
        .map(([userId, count]) => `Multiple confirmed full-discount vouchers for user ${userId} (${count})`),
      ...preventedEvents.slice(0, 3).map((event) => event.error ?? event.stripeEventId),
    ];

    return {
      total: overlaps.length + duplicateVoucherUsers.length + preventedEvents.length,
      overlaps: overlaps.length,
      duplicateVoucherUsers: duplicateVoucherUsers.length,
      preventedLast24h: preventedEvents.length,
      samples,
    };
  },
});

function buildSubscriptionData(
  userId: Id<'users'>,
  planCode: PaidPlanCode,
  args: {
    status?: BillingStatus;
    stripeSubscriptionId?: string;
    stripeCheckoutSessionId?: string;
    stripeCustomerId?: string;
    currentPeriodStart?: number;
    currentPeriodEnd?: number;
    cancelAtPeriodEnd?: boolean;
  },
  now: number,
  stripeEventCreatedAt?: number,
) {
  const status: Exclude<BillingStatus, 'none'> = (args.status ?? 'active') as Exclude<BillingStatus, 'none'>;

  // Calculate expiration for one-off plans
  const expiresAt = resolveSubscriptionExpiresAt(planCode, now, args.currentPeriodEnd);

  return {
    userId,
    planCode,
    status,
    stripeSubscriptionId: args.stripeSubscriptionId,
    stripeCheckoutSessionId: args.stripeCheckoutSessionId,
    stripeCustomerId: args.stripeCustomerId,
    currentPeriodStart: args.currentPeriodStart,
    currentPeriodEnd: args.currentPeriodEnd,
    expiresAt,
    cancelAtPeriodEnd: args.cancelAtPeriodEnd,
    lastStripeEventAt: stripeEventCreatedAt,
    updatedAt: now,
  };
}

/** Processed events keep only the summary: the raw Stripe body holds personal data. */
async function markEventProcessed(ctx: MutationCtx, eventId: Id<'billingEvents'>, now: number) {
  await ctx.db.patch(eventId, {
    status: 'processed',
    processedAt: now,
    error: undefined,
    rawPayload: undefined,
  });
}

async function markEventFailed(ctx: MutationCtx, eventId: Id<'billingEvents'>, error: unknown) {
  await ctx.db.patch(eventId, {
    status: 'failed',
    processedAt: Date.now(),
    error: error instanceof Error ? error.message : 'Unknown billing webhook error',
  });
}

/**
 * Daily sweep: move rows whose access already ended at read time (one-off past
 * expiresAt, recurring past period end plus grace) to the stored `expired`
 * status, so admin views, counts and the integrity digest match what users
 * get. Not a Stripe event: `lastStripeEventAt` is untouched, so a later
 * renewal event still applies.
 */
export const expireLapsedSubscriptions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Reads only live rows through `by_status`; ended rows are never scanned.
    const live = (
      await Promise.all(
        (['active', 'trialing'] as const).map((status) =>
          ctx.db
            .query('billingSubscriptions')
            .withIndex('by_status', (q) => q.eq('status', status))
            .collect(),
        ),
      )
    ).flat();
    const lapsed = live.filter((subscription) => getEffectiveStatus(subscription, now) === 'expired');
    for (const subscription of lapsed) {
      await ctx.db.patch(subscription._id, { status: 'expired', updatedAt: now });
    }
    if (lapsed.length > 0) {
      console.log(`[billing] Marked ${lapsed.length} lapsed subscription(s) expired`);
    }
    return { expired: lapsed.length };
  },
});

/**
 * Ledger row for a Stripe Payment Link sale (the extra coaching session). It
 * grants no plan; the row is the audit trail that ties the payment to the
 * buyer (`client_reference_id` carries the app user id) for reconciliation
 * and refunds. Idempotent by Stripe event id.
 */
export const recordPaymentLinkSale = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    stripeEventId: v.string(),
    type: v.string(),
    createdAt: v.number(),
    stripeCheckoutSessionId: v.string(),
    clientReferenceId: v.optional(v.string()),
    stripeCustomerId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);

    const existing = await getExistingEvent(ctx, args.stripeEventId);
    if (existing) return { duplicate: true, status: 'processed' as const };

    // The Stripe customer mapping is verified; client_reference_id is only a
    // URL parameter anyone can edit, so it is the fallback for guests' links.
    const referencedUserId = args.clientReferenceId ? ctx.db.normalizeId('users', args.clientReferenceId) : null;
    const referencedUser = referencedUserId ? await ctx.db.get(referencedUserId) : null;
    const userId = (await resolveUserId(ctx, args.stripeCustomerId)) ?? referencedUser?._id;

    const now = Date.now();
    await ctx.db.insert('billingEvents', {
      stripeEventId: args.stripeEventId,
      type: args.type,
      status: 'processed',
      createdAt: args.createdAt,
      processedAt: now,
      stripeCheckoutSessionId: args.stripeCheckoutSessionId,
      ...(userId && { userId }),
    });
    return { duplicate: false, status: 'processed' as const };
  },
});
