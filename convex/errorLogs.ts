import { mutation, query, internalQuery, internalMutation, type QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { ERROR_LOG_KEY_PATTERN, ERROR_LOG_LIMITS } from '../src/lib/constants/validation';
import { getAuthUserId } from './auth';
import { browserInfoValidator } from './lib/validators';
import { requireAdmin } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { AI_JOB_ERRORS } from '../src/lib/constants/ai-job-errors';
import { DAY_MS } from './lib/time';
import { retentionDaysOf } from './lib/tables';

/**
 * Persist a client error report.
 *
 * Server-bridge only (via /api/error-log, which applies the IP rate limit): a
 * direct browser call could flood the ops table with arbitrary rows. No email,
 * CV text, CV file or file name is stored (audit R-06): the report keeps the
 * signed-in account's ID, which Convex derives from the forwarded session.
 */
export const submit = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    feature: v.string(),
    errorType: v.string(),
    errorMessage: v.string(),
    errorStack: v.optional(v.string()),
    cvFileSize: v.optional(v.number()),
    cvFileType: v.optional(v.string()),
    cvContentLength: v.optional(v.number()),
    brutalityLevel: v.optional(v.string()),
    browserInfo: browserInfoValidator,
    pageUrl: v.string(),
    phase: v.string(),
  },
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);
    // Grouped into object keys by getStats and the digest: identifiers only.
    if (!ERROR_LOG_KEY_PATTERN.test(args.feature) || !ERROR_LOG_KEY_PATTERN.test(args.phase)) {
      throw new ConvexError('Invalid error report feature or phase');
    }
    const userId = (await getAuthUserId(ctx)) ?? undefined;

    const errorId = await ctx.db.insert('errorLogs', {
      feature: args.feature,
      errorType: args.errorType,
      errorMessage: args.errorMessage.slice(0, ERROR_LOG_LIMITS.message),
      errorStack: args.errorStack?.slice(0, ERROR_LOG_LIMITS.stack),
      userId,
      cvFileSize: args.cvFileSize,
      cvFileType: args.cvFileType,
      cvContentLength: args.cvContentLength,
      brutalityLevel: args.brutalityLevel,
      browserInfo: args.browserInfo,
      pageUrl: args.pageUrl,
      timestamp: Date.now(),
      phase: args.phase,
      status: 'new',
    });

    return { success: true, errorId };
  },
});

/**
 * List error logs for admin view.
 * Ordered by timestamp, newest first.
 * Paginated to avoid loading entire table.
 */
const MAX_LIST_LIMIT = 200;
const LOG_STATUSES = ['new', 'reviewed', 'resolved'] as const;

export const list = query({
  args: {
    feature: v.optional(v.string()),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { feature, status, limit = 50 }) => {
    await requireAdmin(ctx);
    // Clamp the page size and drive the narrowest available index instead of
    // over-fetching and filtering in memory.
    const take = Math.min(Math.max(limit, 1), MAX_LIST_LIMIT);

    const knownStatus = LOG_STATUSES.find((known) => known === status);

    if (feature) {
      // One read per status asked for: the newest of each, so rows of another status never hide a match.
      const statuses = status ? LOG_STATUSES.filter((known) => known === status) : LOG_STATUSES;
      const newest = await Promise.all(
        statuses.map((each) =>
          ctx.db
            .query('errorLogs')
            .withIndex('by_feature_status', (q) => q.eq('feature', feature).eq('status', each))
            .order('desc')
            .take(take),
        ),
      );
      return newest
        .flat()
        .sort((a, b) => b._creationTime - a._creationTime)
        .slice(0, take);
    }

    if (knownStatus) {
      return await ctx.db
        .query('errorLogs')
        .withIndex('by_status', (q) => q.eq('status', knownStatus))
        .order('desc')
        .take(take);
    }

    return await ctx.db.query('errorLogs').withIndex('by_timestamp').order('desc').take(take);
  },
});

/**
 * Update error log status (admin action).
 */
export const updateStatus = mutation({
  args: {
    errorId: v.id('errorLogs'),
    status: v.union(v.literal('new'), v.literal('reviewed'), v.literal('resolved')),
  },
  handler: async (ctx, { errorId, status }) => {
    await requireAdmin(ctx);
    await ctx.db.patch(errorId, { status });
    return { success: true };
  },
});

/**
 * Delete an error log (admin action).
 */
export const remove = mutation({
  args: { errorId: v.id('errorLogs') },
  handler: async (ctx, { errorId }) => {
    await requireAdmin(ctx);
    await ctx.db.delete(errorId);
    return { success: true };
  },
});

/**
 * The key getStats and getDigestData count a stored `feature` or `phase`
 * under. Rows older than the `submit` check stay for the 90-day retention
 * window and may hold any string, but a key must be a Convex field name
 * (printable ASCII, no leading '$'; the encoder drops '__proto__'). Any other
 * name, or one starting with '?', becomes '?' plus its JSON-quoted,
 * ASCII-escaped form, so a crafted report keeps its own bucket and cannot fail
 * the query. Group in a Map so 'constructor' gets its own bucket too.
 */
function errorLogGroupKey(name: string): string {
  if (/^[\x20-\x7e]{1,100}$/.test(name) && !/^[$?]/.test(name) && name !== '__proto__') return name;
  // Per UTF-16 unit (no `u` flag), so astral characters and lone surrogates escape too.
  const quoted = JSON.stringify(name.slice(0, 100));
  return `?${quoted.replace(/[^\x20-\x7e]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)}`;
}

/**
 * Most rows the stats and the digest read. Public routes write them (rate
 * limited per IP only), so a flood must not push a read past the per-query
 * limit; at about 10 KB per row this stays well under it. Newest rows first.
 */
export const ERROR_LOG_READ_CAP = 1000;

async function readRecentLogs(ctx: QueryCtx, since: number) {
  const rows = await ctx.db
    .query('errorLogs')
    .withIndex('by_timestamp', (q) => q.gte('timestamp', since))
    .order('desc')
    .take(ERROR_LOG_READ_CAP + 1);
  const truncated = rows.length > ERROR_LOG_READ_CAP;
  return { logs: truncated ? rows.slice(0, ERROR_LOG_READ_CAP) : rows, truncated };
}

/**
 * Get error log stats for dashboard.
 * Optimized: uses index for recent count query instead of full scan.
 */
export const getStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const sevenDaysAgo = Date.now() - 7 * DAY_MS;

    const { logs: recentLogs, truncated } = await readRecentLogs(ctx, sevenDaysAgo);

    const byStatus = { new: 0, reviewed: 0, resolved: 0 };
    const byFeature = new Map<string, number>();
    const byPhase = new Map<string, number>();
    const count = (counts: Map<string, number>, name: string) => {
      const key = errorLogGroupKey(name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };

    for (const log of recentLogs) {
      byStatus[log.status as keyof typeof byStatus]++;
      count(byFeature, log.feature);
      count(byPhase, log.phase);
    }

    return {
      total: recentLogs.length,
      byStatus,
      byFeature: Object.fromEntries(byFeature),
      byPhase: Object.fromEntries(byPhase),
      recentCount: recentLogs.length,
      truncated,
    };
  },
});

const CLEANUP_BATCH_SIZE = 500;

/**
 * Retention sweep: delete error logs older than 90 days. Batched
 * (<=500 deletes/run) to stay well under the per-mutation write limit; a full
 * batch schedules the next one, so a backlog drains in the same night.
 */
export const cleanupOld = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - retentionDaysOf('errorLogs') * DAY_MS;
    const old = await ctx.db
      .query('errorLogs')
      .withIndex('by_timestamp', (q) => q.lt('timestamp', cutoff))
      .take(CLEANUP_BATCH_SIZE);

    for (const log of old) await ctx.db.delete(log._id);
    if (old.length === CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.errorLogs.cleanupOld, {});
    }
    return { deleted: old.length };
  },
});

const DIGEST_SAMPLE_LIMIT = 3;
const AI_JOB_CORRELATION_WINDOW_MS = 5 * 60 * 1000;
const DIGEST_DETAIL_LIMIT = 800;

/**
 * Correlate a client-side AI failure with its durable job without returning
 * identity or career data. Only MALFORMED_TOOL_OUTPUT details are eligible:
 * `aiJob.ts` constructs those from validator names, violation ids and paths.
 * Provider errors can contain request text and must stay out of email.
 */
async function getSafeAiJobDetail(ctx: QueryCtx, errorLog: Doc<'errorLogs'>): Promise<string | undefined> {
  if (errorLog.errorMessage !== AI_JOB_ERRORS.malformedToolOutput) return undefined;

  const user = errorLog.userId ? await ctx.db.get(errorLog.userId) : null;
  if (!user) return undefined;

  const failedJobs = await ctx.db
    .query('aiJobs')
    .withIndex('by_user_type_status', (q) =>
      q.eq('userId', user._id).eq('type', errorLog.feature).eq('status', 'failed'),
    )
    .order('desc')
    .take(10);

  const match = failedJobs
    .filter(
      (job) =>
        job.error === AI_JOB_ERRORS.malformedToolOutput &&
        typeof job.errorDetail === 'string' &&
        Math.abs((job.completedAt ?? job.createdAt) - errorLog.timestamp) <= AI_JOB_CORRELATION_WINDOW_MS,
    )
    .sort(
      (left, right) =>
        Math.abs((left.completedAt ?? left.createdAt) - errorLog.timestamp) -
        Math.abs((right.completedAt ?? right.createdAt) - errorLog.timestamp),
    )[0];

  return match?.errorDetail?.replace(/\s+/gu, ' ').slice(0, DIGEST_DETAIL_LIMIT);
}

export const getDigestData = internalQuery({
  args: {},
  handler: async (ctx) => {
    const oneDayAgo = Date.now() - DAY_MS;

    const { logs: recentErrors, truncated } = await readRecentLogs(ctx, oneDayAgo);

    const newErrors = recentErrors.filter((e) => e.status === 'new');

    const byFeature = new Map<string, { count: number; samples: string[] }>();
    for (const err of newErrors) {
      const key = errorLogGroupKey(err.feature);
      let entry = byFeature.get(key);
      if (!entry) byFeature.set(key, (entry = { count: 0, samples: [] }));
      entry.count++;
      if (entry.samples.length < DIGEST_SAMPLE_LIMIT) {
        const detail = await getSafeAiJobDetail(ctx, err);
        const sample = detail ? `${err.errorMessage} — ${detail}` : err.errorMessage.slice(0, 120);
        if (!entry.samples.includes(sample)) entry.samples.push(sample);
      }
    }

    return { total: newErrors.length, truncated, byFeature: Object.fromEntries(byFeature) };
  },
});
