import { mutation, internalMutation } from './_generated/server';
import { v } from 'convex/values';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { internal } from './_generated/api';
import { MAX_RATE_LIMIT_WINDOW_MS, consumeRateLimit } from './lib/rateLimit';

const CLEANUP_BATCH_SIZE = 500;

const ONE_HOUR_MS = 60 * 60 * 1000;

/*
 * Callers of the shared table (all through lib/rateLimit.consumeWindow, which
 * refuses a window longer than MAX_RATE_LIMIT_WINDOW_MS):
 * - 1 min: cohort progress reads (cohorts.ts), Whisper burst (transcriptionUsage.ts).
 * - 1 h: API limits through `checkAndIncrement` (RATE_LIMITS, the auth-email IP budget, the voice routes,
 *   `mcp-user:<userId>` keys for the MCP per-user ceiling, `user:<userId>` per-route buckets shared by
 *   web routes and user MCP tools (checkUserRouteBudget) and `oauth-client:<clientId>:<ip>` keys for
 *   /api/oauth/token),
 *   client events (featureEvents, jobSearchEvents), auth emails per inbox (authEmailThrottle.ts),
 *   PDF renders (aiUsageReservations.ts).
 * - 24 h: TTS synthesis (ttsQueries.ts), Whisper calls and seconds (transcriptionUsage.ts), profile image and
 *   audio upload URLs (users.ts, mockInterviews.ts), failed sync MCP calls (aiJobs.recordSyncFailure).
 */

/**
 * Check and increment IP rate limit.
 * Returns whether the request is allowed and remaining requests.
 *
 * Server-bridge only: the caller controls ip/window/maxRequests, so an
 * unauthenticated browser call could reset or poison rate-limit windows.
 */
export const checkAndIncrement = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    ip: v.string(),
    endpoint: v.string(),
    windowMs: v.number(),
    maxRequests: v.number(),
  },
  returns: v.object({
    allowed: v.boolean(),
    remaining: v.number(),
    resetTime: v.number(),
  }),
  handler: async (ctx, { bridgeSecret, ip, endpoint, windowMs, maxRequests }) => {
    requireBridgeSecret(bridgeSecret);
    return await consumeRateLimit(ctx, { key: ip, endpoint, windowMs, maxRequests });
  },
});

/**
 * Cleanup expired rate limit entries.
 * Called by cron every hour.
 */
export const cleanupExpired = internalMutation({
  args: {},
  returns: v.object({ deletedEntries: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    // Delete entries whose window has fully expired. Cutoff covers the longest
    // window any caller uses (MAX_RATE_LIMIT_WINDOW_MS) plus a 1h margin, so an
    // active counter is never pruned mid-window. Short 1h IP windows simply
    // linger a little longer, which is harmless.
    const cutoff = now - (MAX_RATE_LIMIT_WINDOW_MS + ONE_HOUR_MS);

    // Bounded batch + self-reschedule so a backlog (e.g. after an outage) never
    // pushes one transaction past the read/write limits.
    const expired = await ctx.db
      .query('ipRateLimits')
      .withIndex('by_window', (q) => q.lt('windowStart', cutoff))
      .take(CLEANUP_BATCH_SIZE);
    for (const entry of expired) {
      await ctx.db.delete(entry._id);
    }
    if (expired.length === CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.ipRateLimit.cleanupExpired, {});
    }

    return { deletedEntries: expired.length };
  },
});
