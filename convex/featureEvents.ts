import { internalMutation, mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { requireAdmin, requireAuthenticatedUser } from './lib/authHelpers';
import { CLIENT_EVENT_LIMIT, consumeRateLimit } from './lib/rateLimit';
import { utcDay } from './lib/utils';
import { DAY_MS } from './lib/time';
import { retentionDaysOf } from './lib/tables';
import { dayWindow } from './lib/dailyCounter';
import {
  FUNNEL_EVENTS,
  FUNNEL_FEATURES,
  funnelEventValidator,
  funnelFeatureValidator,
  isCountedFeatureEvent,
  recordFeatureEvent,
} from './lib/featureEvents';

/** Rows carry a userId, so they are personal data and are not kept forever. */
export const FEATURE_EVENT_RETENTION_DAYS = retentionDaysOf('featureEvents');
const CLEANUP_BATCH_SIZE = 500;

/**
 * Track a feature event (fire-and-forget from client or the user MCP).
 * Signed-in callers only: the tools themselves require a session, and an
 * anonymous public mutation let anyone grow the table without bound. Values
 * are literal unions; legacy `metadata` is accepted but dropped, and each
 * user is capped per hour; the excess is dropped without an error so a busy
 * tab never surfaces tracking failures.
 */
export const track = mutation({
  args: {
    feature: funnelFeatureValidator,
    event: funnelEventValidator,
    source: v.optional(v.union(v.literal('web'), v.literal('mcp'))),
    /** Sent by bundles from before the allowlist; accepted so old tabs keep working, never stored. */
    metadata: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const limit = await consumeRateLimit(ctx, {
      key: `featureEvents:${userId}`,
      endpoint: 'featureEvents.track',
      ...CLIENT_EVENT_LIMIT,
    });
    if (!limit.allowed) return null;
    await recordFeatureEvent(ctx, { userId, feature: args.feature, event: args.event, source: args.source });
    return null;
  },
});

/** Daily retention sweep for featureEvents (all features, incl. jobSearch). */
export const cleanupOld = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - FEATURE_EVENT_RETENTION_DAYS * DAY_MS;
    const old = await ctx.db
      .query('featureEvents')
      .withIndex('by_created', (q) => q.lt('createdAt', cutoff))
      .take(CLEANUP_BATCH_SIZE);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.featureEvents.cleanupOld, {});
    }
    return old.length;
  },
});

/**
 * Get funnel stats per feature for admin dashboard: started/completed/error
 * counts and conversion rate over the last `days` UTC days (today included),
 * read from the daily counters (at most 8 features x 3 events rows a day).
 */
export const getFunnelStats = query({
  args: {
    days: v.optional(v.number()),
  },
  handler: async (ctx, { days = 30 }) => {
    await requireAdmin(ctx);

    const { window, sinceDay } = dayWindow(days, FEATURE_EVENT_RETENTION_DAYS);
    const rows = await ctx.db
      .query('featureEventDailyCounts')
      .withIndex('by_key', (q) => q.gte('day', sinceDay))
      .take((window + 1) * FUNNEL_FEATURES.length * FUNNEL_EVENTS.length);

    return FUNNEL_FEATURES.map((feature) => {
      const total = (event: string) =>
        rows.filter((r) => r.feature === feature && r.event === event).reduce((sum, r) => sum + r.count, 0);
      const started = total('started');
      const completed = total('completed');
      const errors = total('error');

      return {
        feature,
        started,
        completed,
        errors,
        conversionRate: started > 0 ? Math.round((completed / started) * 100) : 0,
      };
    });
  },
});

/** Events of one UTC day read per rebuild call; a busier day is reported, not miscounted. */
const REBUILD_DAY_LIMIT = 8000;

/**
 * Operator one-off after deploying the counters (`bunx convex run
 * featureEvents:rebuildDailyCounts`): recount each UTC day from the stored
 * events, today back to the retention limit, one day per transaction, and
 * overwrite that day's counters. Overwriting makes it safe to run again, and
 * a day counted in one transaction cannot race `track`.
 */
export const rebuildDailyCounts = internalMutation({
  args: { daysAgo: v.optional(v.number()) },
  handler: async (ctx, { daysAgo = 0 }) => {
    const day = utcDay(Date.now() - daysAgo * DAY_MS);
    const start = Date.parse(`${day}T00:00:00.000Z`);
    const events = await ctx.db
      .query('featureEvents')
      .withIndex('by_created', (q) => q.gte('createdAt', start).lt('createdAt', start + DAY_MS))
      .take(REBUILD_DAY_LIMIT + 1);
    let skipped = false;
    if (events.length > REBUILD_DAY_LIMIT) {
      console.warn(`featureEvents.rebuildDailyCounts: ${day} has over ${REBUILD_DAY_LIMIT} events; left as counted`);
      skipped = true;
    } else {
      const counts = new Map<string, number>();
      for (const e of events) {
        if (!isCountedFeatureEvent(e.feature, e.event)) continue;
        const key = `${e.feature}|${e.event}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const existing = await ctx.db
        .query('featureEventDailyCounts')
        .withIndex('by_key', (q) => q.eq('day', day))
        .take(FUNNEL_FEATURES.length * FUNNEL_EVENTS.length * 2);
      for (const row of existing) await ctx.db.delete(row._id);
      for (const [key, count] of counts) {
        const [feature, event] = key.split('|');
        await ctx.db.insert('featureEventDailyCounts', { day, feature, event, count });
      }
    }
    if (daysAgo < FEATURE_EVENT_RETENTION_DAYS) {
      await ctx.scheduler.runAfter(0, internal.featureEvents.rebuildDailyCounts, { daysAgo: daysAgo + 1 });
    }
    return { day, events: events.length, skipped };
  },
});
