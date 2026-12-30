import { mutation, query } from './_generated/server';
import { v, ConvexError, type VLiteral } from 'convex/values';
import { normalizeEmail } from './lib/utils';
import { validateEmail } from './lib/emailValidation';
import { requireAdmin } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { FEEDBACK_LIMITS } from '../src/lib/constants/validation';
import { FEEDBACK_FEATURES, type FeedbackFeature } from './lib/features';
import { DAY_MS } from './lib/time';

const feedbackFeatureValidator = v.union(
  ...(FEEDBACK_FEATURES.map((feature) => v.literal(feature)) as [
    VLiteral<FeedbackFeature>,
    ...VLiteral<FeedbackFeature>[],
  ]),
);

/**
 * Submit contextual feedback after using a feature.
 * Simple single-field input - captures message and context automatically.
 * Only writable through `/api/feedback` (bridge-gated) so the IP rate limit
 * and field bounds always apply to anonymous callers.
 */
export const submit = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    message: v.string(),
    feature: v.optional(feedbackFeatureValidator),
    pageUrl: v.string(),
    email: v.optional(v.string()),
    analysisId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);
    if (args.message.trim().length < 10) {
      throw new ConvexError({ code: 'MESSAGE_TOO_SHORT' });
    }
    if (args.message.length > FEEDBACK_LIMITS.message || args.pageUrl.length > FEEDBACK_LIMITS.pageUrl) {
      throw new ConvexError({ code: 'FIELD_TOO_LONG' });
    }
    if (args.analysisId && args.analysisId.length > FEEDBACK_LIMITS.analysisId) {
      throw new ConvexError({ code: 'FIELD_TOO_LONG' });
    }

    // Normalize and validate email if provided
    const email = args.email ? normalizeEmail(args.email) : undefined;
    if (email) {
      const result = validateEmail(email);
      if (!result.ok) {
        throw new ConvexError({ code: 'EMAIL_REJECTED', reason: result.code });
      }
    }

    const feedbackId = await ctx.db.insert('feedback', {
      message: args.message.trim(),
      feature: args.feature || 'general',
      pageUrl: args.pageUrl,
      email,
      analysisId: args.analysisId,
      status: 'new',
      createdAt: Date.now(),
    });

    return { success: true, feedbackId };
  },
});

/**
 * List all feedback for admin view.
 * Ordered by creation date, newest first.
 */
export const list = query({
  args: {
    status: v.optional(v.union(v.literal('new'), v.literal('reviewed'), v.literal('archived'))),
    feature: v.optional(feedbackFeatureValidator),
  },
  handler: async (ctx, { status, feature }) => {
    await requireAdmin(ctx);
    // Narrow by index when a status filter is given; always bound the read so
    // unbounded table growth can't blow the 16MB limit. Newest first.
    const MAX_RESULTS = 500;
    const feedback = status
      ? await ctx.db
          .query('feedback')
          .withIndex('by_status', (q) => q.eq('status', status))
          .order('desc')
          .take(MAX_RESULTS)
      : await ctx.db.query('feedback').order('desc').take(MAX_RESULTS);

    return feedback.filter((f) => !feature || f.feature === feature);
  },
});

/**
 * Update feedback status (admin action).
 */
export const updateStatus = mutation({
  args: {
    feedbackId: v.id('feedback'),
    status: v.union(v.literal('new'), v.literal('reviewed'), v.literal('archived')),
  },
  handler: async (ctx, { feedbackId, status }) => {
    await requireAdmin(ctx);
    await ctx.db.patch(feedbackId, { status });
    return { success: true };
  },
});

/**
 * Delete feedback (admin action).
 */
export const remove = mutation({
  args: { feedbackId: v.id('feedback') },
  handler: async (ctx, { feedbackId }) => {
    await requireAdmin(ctx);
    await ctx.db.delete(feedbackId);
    return { success: true };
  },
});

/**
 * Get feedback stats for dashboard.
 */
export const getStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    // Bounded scan: stats beyond the most recent 5000 entries are not worth
    // risking the 16MB read limit for an admin dashboard widget.
    const feedback = await ctx.db.query('feedback').order('desc').take(5000);

    const byStatus = {
      new: feedback.filter((f) => f.status === 'new').length,
      reviewed: feedback.filter((f) => f.status === 'reviewed').length,
      archived: feedback.filter((f) => f.status === 'archived').length,
    };

    const byFeature = Object.fromEntries(
      FEEDBACK_FEATURES.map((feature) => [feature, feedback.filter((f) => f.feature === feature).length]),
    ) as Record<FeedbackFeature, number>;

    // Recent (last 7 days)
    const sevenDaysAgo = Date.now() - 7 * DAY_MS;
    const recentCount = feedback.filter((f) => f.createdAt > sevenDaysAgo).length;

    return {
      total: feedback.length,
      byStatus,
      byFeature,
      recentCount,
    };
  },
});
