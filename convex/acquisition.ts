import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import type { GenericDatabaseReader } from 'convex/server';
import { requireAdmin, requireAuthenticatedUser } from './lib/authHelpers';
import { isCompletedSignup } from './lib/authUserLink';
import { isGiftSubscription, isOneOffPlan } from './lib/billingHelpers';
import {
  clickIdTypeValidator,
  compareBySignups,
  INVALID_CAPTURED_AT,
  isAttributable,
  isTagged,
  normalizeTouch,
  touchSourceLabel,
  UNATTRIBUTED_SOURCE as UNATTRIBUTED,
} from './lib/acquisition';
import type { DataModel, Doc, Id } from './_generated/dataModel';
import { DAY_MS } from './lib/time';

/** Only an account this young can still claim the campaign it came from. */
export const ATTRIBUTION_WINDOW_MS = DAY_MS;
/**
 * A touch captured later than this after the sign-up is a visit by someone
 * already signed up, not how they arrived. The margin keeps the touch the
 * browser re-reads right after sign-up (an OAuth return, the offer resume).
 */
export const POST_SIGNUP_GRACE_MS = 5 * 60 * 1000;
/** An older touch is not this visit's campaign: the browser drops it, the server refuses it. */
export const MAX_TOUCH_AGE_MS = 30 * DAY_MS;

/**
 * Store the campaign the caller's new account arrived from. Public, so the
 * user comes from the session, the payload is re-normalized, and the row is
 * write-once: later visits (or a replayed call) never overwrite it.
 *
 * `ageMs` is the browser's `Date.now() - capturedAt` at send time: the server
 * dates the touch as `now - ageMs`, so a wrong browser clock cannot move it.
 * Clients that do not send it are judged by `capturedAt`; a future time is
 * clamped to now. The sign-up time is `signupCompletedAt` (rows from before
 * it existed: `createdAt`, then `_creationTime`).
 */
export const recordFirstTouch = mutation({
  args: {
    source: v.optional(v.string()),
    medium: v.optional(v.string()),
    campaign: v.optional(v.string()),
    content: v.optional(v.string()),
    term: v.optional(v.string()),
    clickIdType: v.optional(clickIdTypeValidator),
    referrerHost: v.optional(v.string()),
    landingPath: v.optional(v.string()),
    capturedAt: v.number(),
    ageMs: v.optional(v.number()),
  },
  returns: v.union(
    v.literal('recorded'),
    v.literal('already_recorded'),
    v.literal('too_late'),
    v.literal('stale'),
    v.literal('empty'),
  ),
  handler: async (ctx, { capturedAt, ageMs, ...input }) => {
    // v.number() lets NaN and ±Infinity through; Math.min would turn Infinity into now.
    if (!Number.isFinite(capturedAt) || (ageMs !== undefined && !Number.isFinite(ageMs))) {
      throw new ConvexError(INVALID_CAPTURED_AT);
    }
    const userId = await requireAuthenticatedUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user) return 'too_late';

    const now = Date.now();
    const signupAt = user.signupCompletedAt ?? user.createdAt ?? user._creationTime;
    if (now - signupAt > ATTRIBUTION_WINDOW_MS) return 'too_late';

    const existing = await ctx.db
      .query('userAcquisition')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (existing) return 'already_recorded';

    const touch = normalizeTouch(input);
    if (!isAttributable(touch)) return 'empty';

    const touchedAt = Math.min(now, ageMs === undefined ? capturedAt : now - ageMs);
    if (now - touchedAt > MAX_TOUCH_AGE_MS) return 'stale';
    if (touchedAt - signupAt > POST_SIGNUP_GRACE_MS) return 'too_late';

    await ctx.db.insert('userAcquisition', { userId, ...touch, capturedAt: touchedAt, recordedAt: now });
    return 'recorded';
  },
});

/**
 * Delete the caller's stored first touch: the browser calls it when analytics
 * consent is withdrawn while signed in, so the server keeps no campaign the
 * visitor no longer agrees to.
 */
export const forgetFirstTouch = mutation({
  args: {},
  returns: v.union(v.literal('deleted'), v.literal('none')),
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    // Write-once (recordFirstTouch checks inside the same transaction): at most one row.
    const row = await ctx.db
      .query('userAcquisition')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!row) return 'none';
    await ctx.db.delete(row._id);
    return 'deleted';
  },
});

/** A checkout that never completed is not a purchase. */
const NOT_PAID_STATUSES = new Set(['incomplete', 'trialing']);
/** Checkout events that carry a Payment Link sale (`billing.recordPaymentLinkSale`). */
const SALE_EVENT_TYPES = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'] as const;

/**
 * Signup rows read per call, newest first; past the bound the result says
 * `truncated`. Convex caps a query at 4096 index reads. Each signup costs up
 * to three (auth account and profile, only for rows from before
 * `signupCompletedAt`, plus its plans) and each plan up to two more (voucher;
 * refunded withdrawal, only when canceled). 500 signups × 7 (two plans each)
 * plus the four fixed reads stays under the cap.
 */
export const SIGNUP_SCAN_LIMIT = 500;
const TOUCH_SCAN_LIMIT = 2 * SIGNUP_SCAN_LIMIT;
const SALE_SCAN_LIMIT = 2000;
/** A user holds a handful of plans; the latest 50 always include any paid one. */
const PLAN_SCAN_LIMIT = 50;

type Db = GenericDatabaseReader<DataModel>;

/**
 * Whether a plan row stands for money received: bought through Stripe (an
 * admin-granted row has no Stripe id), not with a 100% voucher, and not taken
 * back. A canceled one-off plan was revoked (one-offs end as `expired`), as is
 * a row paused by an open chargeback or a refunded withdrawal. A canceled
 * recurring plan counts: it was paid at least once.
 */
async function isMoneyReceived(db: Db, plan: Doc<'billingSubscriptions'>): Promise<boolean> {
  if (NOT_PAID_STATUSES.has(plan.status)) return false;
  if (!plan.stripeSubscriptionId && !plan.stripeCheckoutSessionId) return false;
  if (plan.status === 'canceled') {
    if (plan.disputeHold || isOneOffPlan(plan.planCode)) return false;
    const withdrawal = await db
      .query('withdrawalRequests')
      .withIndex('by_subscription', (q) => q.eq('billingSubscriptionId', plan._id))
      .first();
    if (withdrawal?.status === 'refunded') return false;
  }
  return !(await isGiftSubscription(db, plan));
}

async function hasPaidPlan(db: Db, userId: Id<'users'>): Promise<boolean> {
  const plans = await db
    .query('billingSubscriptions')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .order('desc')
    .take(PLAN_SCAN_LIMIT);
  for (const plan of plans) {
    if (await isMoneyReceived(db, plan)) return true;
  }
  return false;
}

/**
 * Finished onboarding: the `onboardedAt` stamp. A row stamped with
 * `signupCompletedAt` was written by code that also stamps `onboardedAt`, so
 * only older rows need the profile lookup.
 */
async function hasOnboarded(db: Db, user: Doc<'users'>): Promise<boolean> {
  if (user.onboardedAt !== undefined) return true;
  if (user.signupCompletedAt !== undefined) return false;
  const profile = await db
    .query('userProfiles')
    .withIndex('by_user', (q) => q.eq('userId', user._id))
    .first();
  return profile !== null;
}

function campaignOf(touch: Doc<'userAcquisition'> | null) {
  if (!touch) return { source: UNATTRIBUTED, medium: null, campaign: null };
  return { source: touchSourceLabel(touch), medium: touch.medium ?? null, campaign: touch.campaign ?? null };
}

/**
 * Finished sign-ups (no pending OTP, no seeded row that never signed in) in a
 * rolling window grouped by first-touch campaign, with how many finished
 * onboarding and how many paid money (`isMoneyReceived`, or a Payment Link
 * sale). `totals.attributed`: any touch; `totals.tagged`: a touch from a link
 * with UTM labels. Aggregates only: no user IDs or emails leave this query.
 * Admin-only (staff MCP `stats_acquisition`).
 */
export const getStats = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, { days: requestedDays }) => {
    await requireAdmin(ctx);

    const days = Math.min(90, Math.max(1, Math.floor(requestedDays ?? 30)));
    const endAt = Date.now();
    const startAt = endAt - days * DAY_MS;

    const signupRows = await ctx.db
      .query('users')
      .withIndex('by_creation_time', (q) => q.gte('_creationTime', startAt))
      .order('desc')
      .take(SIGNUP_SCAN_LIMIT + 1);
    const users = signupRows.slice(0, SIGNUP_SCAN_LIMIT);
    const signupsTruncated = signupRows.length > SIGNUP_SCAN_LIMIT;
    // A touch is recorded after its account exists, so every touch of these
    // users was recorded after the window start (or, when the read stopped
    // early, after the oldest user read was created).
    const touchesSince = signupsTruncated ? users[users.length - 1]._creationTime : startAt;

    const [touches, ...saleEvents] = await Promise.all([
      ctx.db
        .query('userAcquisition')
        .withIndex('by_recordedAt', (q) => q.gte('recordedAt', touchesSince))
        .order('desc')
        .take(TOUCH_SCAN_LIMIT + 1),
      ...SALE_EVENT_TYPES.map((type) =>
        ctx.db
          .query('billingEvents')
          .withIndex('by_type_createdAt', (q) => q.eq('type', type).gte('createdAt', startAt))
          .order('desc')
          .take(SALE_SCAN_LIMIT + 1),
      ),
    ]);
    const truncated =
      signupsTruncated ||
      touches.length > TOUCH_SCAN_LIMIT ||
      saleEvents.some((events) => events.length > SALE_SCAN_LIMIT);
    const touchByUser = new Map(touches.map((touch) => [touch.userId as string, touch]));
    // Payment Link sales have no plan row: the processed event carries the buyer.
    const paymentLinkBuyers = new Set(
      saleEvents
        .flat()
        .filter((event) => event.status === 'processed' && event.userId)
        .map((event) => event.userId as string),
    );

    const totals = { signups: 0, attributed: 0, tagged: 0, onboarded: 0, paid: 0 };
    const groups = new Map<
      string,
      {
        source: string;
        medium: string | null;
        campaign: string | null;
        signups: number;
        onboarded: number;
        paid: number;
      }
    >();

    for (const user of users) {
      if (user.isAdmin) continue;
      if (!(await isCompletedSignup(ctx.db, user))) continue;
      const touch = touchByUser.get(user._id as string) ?? null;
      const onboarded = await hasOnboarded(ctx.db, user);
      const paid = paymentLinkBuyers.has(user._id as string) || (await hasPaidPlan(ctx.db, user._id));

      totals.signups += 1;
      if (touch) totals.attributed += 1;
      if (touch && isTagged(touch)) totals.tagged += 1;
      if (onboarded) totals.onboarded += 1;
      if (paid) totals.paid += 1;

      const campaign = campaignOf(touch);
      const key = JSON.stringify([campaign.source, campaign.medium, campaign.campaign]);
      const group = groups.get(key) ?? { ...campaign, signups: 0, onboarded: 0, paid: 0 };
      group.signups += 1;
      if (onboarded) group.onboarded += 1;
      if (paid) group.paid += 1;
      groups.set(key, group);
    }

    const campaigns = [...groups.values()].sort(
      (a, b) => compareBySignups(a, b) || b.paid - a.paid || a.source.localeCompare(b.source),
    );

    return { period: { days, startAt, endAt }, totals, campaigns, truncated };
  },
});
