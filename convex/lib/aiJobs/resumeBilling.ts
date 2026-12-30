import { ConvexError } from 'convex/values';
import type { MutationCtx } from '../../_generated/server';
import type { Doc, Id } from '../../_generated/dataModel';
import { AI_REFUSALS } from '../../../src/lib/constants/ai-job-errors';
import { countResumeExtractsSince, RESUME_EXTRACT_WINDOW_MS, RESUME_EXTRACTS_PER_DAY } from '../billingHelpers';
import { countActiveJobs, isActiveAiJob } from './activeJobs';
import { afterResumeAssistInserted } from '../featureRows';

/**
 * Mi CV bills per delivered assist (`resumeAssists`), recorded on the job's
 * first completion, so a rejected or failed proposal is never charged and a
 * client cannot skip the charge by not saving.
 */

/** Rewrites one questions job may start; a rejected attempt can be retried, not forever. */
const PREPAID_MAX_ATTEMPTS = 3;

type ResumeContext = NonNullable<Doc<'aiJobs'>['resumeContext']>;

/**
 * "Questions, then rewrite" is one assist: the questions job pays it, and the
 * rewrite that carries its id is free. Accepted only for the owner, the same
 * document and field, until one is delivered, one at a time and at most
 * PREPAID_MAX_ATTEMPTS starts. Returns the questions job that pays.
 */
export async function checkPrepaidRewrite(
  ctx: MutationCtx,
  userId: Id<'users'>,
  type: string,
  context: ResumeContext & { prepaidByJobId: Id<'aiJobs'> },
): Promise<Doc<'aiJobs'>> {
  const prepaid = await ctx.db.get(context.prepaidByJobId);
  if (
    type !== 'resumeAssist' ||
    prepaid === null ||
    prepaid.userId !== userId ||
    prepaid.type !== 'resumeQuestions' ||
    prepaid.status !== 'completed' ||
    prepaid.prepaidUsedAt !== undefined ||
    prepaid.resumeContext?.documentId !== context.documentId ||
    prepaid.resumeContext?.target !== context.target
  ) {
    throw new Error('Invalid prepaid rewrite');
  }
  const inFlight = prepaid.prepaidInFlightJobId ? await ctx.db.get(prepaid.prepaidInFlightJobId) : null;
  if (inFlight && isActiveAiJob(inFlight)) throw new Error('Invalid prepaid rewrite: one is already running');
  if ((prepaid.prepaidAttempts ?? 0) >= PREPAID_MAX_ATTEMPTS) {
    throw new Error('Invalid prepaid rewrite: no attempts left');
  }
  return prepaid;
}

/** Link a started rewrite to the questions job that pays it. */
export async function startPrepaidRewrite(ctx: MutationCtx, prepaid: Doc<'aiJobs'>, jobId: Id<'aiJobs'>) {
  await ctx.db.patch(prepaid._id, {
    prepaidInFlightJobId: jobId,
    prepaidAttempts: (prepaid.prepaidAttempts ?? 0) + 1,
  });
}

/** Extractions are free, but at most RESUME_EXTRACTS_PER_DAY a day (running ones included). */
export async function assertUnderResumeExtractCap(ctx: MutationCtx, userId: Id<'users'>, now: number): Promise<void> {
  const [done, running] = await Promise.all([
    countResumeExtractsSince(ctx.db, userId, now - RESUME_EXTRACT_WINDOW_MS),
    countActiveJobs(ctx, userId, 'resumeExtract'),
  ]);
  if (done + running >= RESUME_EXTRACTS_PER_DAY) throw new ConvexError(AI_REFUSALS.usageCeiling);
}

/**
 * Bill a job's first completion: a prepaid rewrite marks its questions job's
 * payment used; any other job with a resumeContext records one assist.
 */
export async function billDeliveredAssist(ctx: MutationCtx, job: Doc<'aiJobs'>, now: number): Promise<void> {
  const context = job.resumeContext;
  if (!context) return;
  if (context.prepaidByJobId) {
    await ctx.db.patch(context.prepaidByJobId, { prepaidUsedAt: now, prepaidInFlightJobId: undefined });
    return;
  }
  await ctx.db.insert('resumeAssists', {
    userId: job.userId,
    documentId: context.documentId,
    target: context.target,
    kind: context.kind,
    aiJobId: job._id,
    createdAt: now,
  });
  await afterResumeAssistInserted(ctx, { userId: job.userId, kind: context.kind });
}
