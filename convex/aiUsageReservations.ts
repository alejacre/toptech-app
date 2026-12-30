import { internalMutation, mutation } from './_generated/server';
import { v } from 'convex/values';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { loadBillingAccount } from './lib/billingHelpers';
import { admitFeatureUse } from './lib/aiAdmission';
import { countInFlightUses } from './lib/aiJobs/activeJobs';
import { consumeWindow } from './lib/rateLimit';
import { isUseBilledFeature } from '../src/lib/constants/ai-job-types';

const RESERVATION_TTL_MS = 2 * 60 * 1000;
const PDF_RENDER_FEATURE = 'pdfRender';
const PDF_RENDER_RESERVATION_TTL_MS = 2 * 60 * 1000;
const PDF_RENDER_HOURLY_LIMIT = 12;
const PDF_RENDER_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const PDF_RENDER_RATE_LIMIT_ENDPOINT = 'pdf:authenticated-user';

// The args validator is a published contract; `mockInterview` stays accepted
// there but is refused below, since its quota counts voice minutes, not uses.
const featureValidator = v.union(
  v.literal('cvRoast'),
  v.literal('salary'),
  v.literal('linkedin'),
  v.literal('mockInterview'),
  v.literal('coverLetter'),
  v.literal('resumeBuilder'),
  v.literal('jobFit'),
  v.literal('selfMapping'),
);

/**
 * Atomically reserve one finite feature slot before a synchronous AI call.
 * Unlimited and allowlisted users need no reservation but still receive their
 * server-derived model tier, and still stop at the internal ceiling.
 */
export const reserve = mutation({
  args: { feature: featureValidator },
  returns: v.object({
    reservationId: v.union(v.id('aiUsageReservations'), v.null()),
    modelTier: v.union(v.literal('haiku'), v.literal('sonnet')),
  }),
  handler: async (ctx, { feature }) => {
    const userId = await requireAuthenticatedUser(ctx);
    if (!isUseBilledFeature(feature)) throw new Error(`No AI call spends a use of ${feature}`);
    const now = Date.now();
    const account = await loadBillingAccount(ctx.db, userId, now);
    // Web jobs still running bill on completion, so they hold a slot too.
    const inFlight = await countInFlightUses(ctx, userId, feature, now);
    const admission = await admitFeatureUse(ctx.db, userId, account, feature, inFlight, now);
    const modelTier = account.entitlements.modelTier;
    if (admission.kind === 'ceiling') return { reservationId: null, modelTier };

    const reservationId = await ctx.db.insert('aiUsageReservations', {
      userId,
      feature,
      createdAt: now,
      expiresAt: now + RESERVATION_TTL_MS,
    });
    return { reservationId, modelTier };
  },
});

/**
 * Release an AI reservation after the owning user's tool call finishes. The
 * PDF render lock is left alone: only `releasePdfRender` frees it.
 */
export const release = mutation({
  args: { reservationId: v.id('aiUsageReservations') },
  returns: v.null(),
  handler: async (ctx, { reservationId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const reservation = await ctx.db.get(reservationId);
    if (reservation?.userId === userId && reservation.feature !== PDF_RENDER_FEATURE) {
      await ctx.db.delete(reservationId);
    }
    return null;
  },
});

/**
 * Atomically reserve one synchronous PDF render (one at a time) and one hourly
 * user slot on the shared per-user window counter. The authenticated user ID,
 * fixed limit, window, and reservation TTL are all server-derived. The
 * persisted key never contains the account email. A PDF render is not an AI
 * call; its lock lives in `aiUsageReservations` under its own `feature` value.
 */
export const reservePdfRender = mutation({
  args: {},
  returns: v.union(
    v.object({
      status: v.literal('reserved'),
      reservationId: v.id('aiUsageReservations'),
      expiresAt: v.number(),
    }),
    v.object({
      status: v.literal('denied'),
      retryAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const now = Date.now();
    const key = `user:${userId}`;

    const active = await ctx.db
      .query('aiUsageReservations')
      .withIndex('by_user_feature', (q) => q.eq('userId', userId).eq('feature', PDF_RENDER_FEATURE))
      .filter((q) => q.gt(q.field('expiresAt'), now))
      .first();
    if (active) return { status: 'denied' as const, retryAt: active.expiresAt };

    const window = { key, endpoint: PDF_RENDER_RATE_LIMIT_ENDPOINT, windowMs: PDF_RENDER_RATE_LIMIT_WINDOW_MS };
    const slot = await consumeWindow(ctx, { ...window, amount: 1, limit: PDF_RENDER_HOURLY_LIMIT });
    if (!slot.allowed) return { status: 'denied' as const, retryAt: slot.resetTime };

    const expiresAt = now + PDF_RENDER_RESERVATION_TTL_MS;
    const reservationId = await ctx.db.insert('aiUsageReservations', {
      userId,
      feature: PDF_RENDER_FEATURE,
      createdAt: now,
      expiresAt,
    });
    return { status: 'reserved' as const, reservationId, expiresAt };
  },
});

/** Release only the current user's dedicated PDF reservation. */
export const releasePdfRender = mutation({
  args: { reservationId: v.id('aiUsageReservations') },
  returns: v.null(),
  handler: async (ctx, { reservationId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const reservation = await ctx.db.get(reservationId);
    if (reservation?.userId === userId && reservation.feature === PDF_RENDER_FEATURE) {
      await ctx.db.delete(reservationId);
    }
    return null;
  },
});

/** Remove reservations left behind when a route is terminated mid-request. */
export const cleanupExpired = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx) => {
    const expired = await ctx.db
      .query('aiUsageReservations')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', Date.now()))
      .take(500);
    for (const reservation of expired) await ctx.db.delete(reservation._id);
    return { deleted: expired.length };
  },
});
