import { internalMutation, type MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import { summarizeStripePayload } from './lib/billingEventSummary';
import { deleteFileIfPresent } from './lib/storageCleanup';
import { DAY_MS } from './lib/time';
import { batchSizeOf, retentionDaysOf, storageIdsIn } from './lib/tables';
import { decrementCounts } from './lib/tableCounts';

/**
 * Daily retention sweep. Periods are deliberately
 * conservative and listed in convex/lib/tables.ts; career content of an
 * existing account (CVs, resumes, applications, interviews) is never swept
 * here, it lives until the user deletes it or the account.
 */

/** Periods in days, from the table registry; the privacy page quotes them. */
export const RETENTION = {
  /** Raw Stripe body of an event that failed or never finished, for debugging. */
  billingRawPayloadDays: retentionDaysOf('billingEvents'),
  /** Finished AI jobs (prompt, result copy, screenshots); the feature row keeps the result. */
  aiJobDays: retentionDaysOf('aiJobs'),
  feedbackDays: retentionDaysOf('feedback'),
  resourceDownloadDays: retentionDaysOf('resourceDownloads'),
  enterpriseLeadDays: retentionDaysOf('enterpriseLeads'),
  careerDiagnosticLeadDays: retentionDaysOf('careerDiagnosticLeads'),
} as const;

const DEFAULT_BATCH = { billingEvents: 100, rows: 200 } as const;

async function stripStaleBillingPayloads(ctx: MutationCtx, now: number): Promise<boolean> {
  const cutoff = now - RETENTION.billingRawPayloadDays * DAY_MS;
  let full = false;
  for (const status of ['failed', 'processing'] as const) {
    const rows = await ctx.db
      .query('billingEvents')
      .withIndex('by_status_createdAt', (q) => q.eq('status', status).lt('createdAt', cutoff))
      .filter((q) => q.neq(q.field('rawPayload'), undefined))
      .take(DEFAULT_BATCH.billingEvents);
    for (const row of rows) {
      await ctx.db.patch(row._id, {
        summary: row.summary ?? summarizeStripePayload(row.rawPayload),
        rawPayload: undefined,
      });
    }
    full ||= rows.length === DEFAULT_BATCH.billingEvents;
  }
  return full;
}

async function deleteOldAiJobs(ctx: MutationCtx, now: number): Promise<boolean> {
  const cutoff = now - RETENTION.aiJobDays * DAY_MS;
  const batch = batchSizeOf('aiJobs', DEFAULT_BATCH.rows);
  const rows = await ctx.db
    .query('aiJobs')
    .withIndex('by_creation_time', (q) => q.lt('_creationTime', cutoff))
    // A job cannot stay pending for a year (failStuckJobs), but never cut one short.
    .filter((q) => q.or(q.eq(q.field('status'), 'completed'), q.eq(q.field('status'), 'failed')))
    .take(batch);
  for (const job of rows) {
    for (const storageId of storageIdsIn('aiJobs', job)) await deleteFileIfPresent(ctx, storageId);
    await ctx.db.delete(job._id);
  }
  return rows.length === batch;
}

/** Delete one batch of rows older than the table's retention period. */
async function deleteExpired(
  ctx: MutationCtx,
  table: 'feedback' | 'resourceDownloads' | 'enterpriseLeads' | 'careerDiagnosticLeads',
  now: number,
): Promise<boolean> {
  const batch = batchSizeOf(table, DEFAULT_BATCH.rows);
  const rows = await ctx.db
    .query(table)
    .withIndex('by_creation_time', (q) => q.lt('_creationTime', now - retentionDaysOf(table) * DAY_MS))
    .take(batch);
  for (const row of rows) await ctx.db.delete(row._id);
  await decrementCounts(ctx, table, rows);
  return rows.length === batch;
}

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const backlog = [
      await stripStaleBillingPayloads(ctx, now),
      await deleteOldAiJobs(ctx, now),
      await deleteExpired(ctx, 'feedback', now),
      await deleteExpired(ctx, 'resourceDownloads', now),
      await deleteExpired(ctx, 'enterpriseLeads', now),
      await deleteExpired(ctx, 'careerDiagnosticLeads', now),
    ].some(Boolean);
    // Chain bounded batches until any accumulated backlog is drained.
    if (backlog) await ctx.scheduler.runAfter(0, internal.retention.sweep, {});
    return { backlog };
  },
});
