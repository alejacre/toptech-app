import type { MutationCtx } from '../../_generated/server';
import type { Doc, Id } from '../../_generated/dataModel';
import { internal } from '../../_generated/api';
import type { Infer } from 'convex/values';
import { getAuthUserId } from '../../auth';
import { loadBillingAccount } from '../billingHelpers';
import { modelForTier, tierForModel } from '../../../src/lib/constants/ai-models';
import { admitFeatureUse, assertNotBlocked } from '../aiAdmission';
import { assertPersistContextAllowed, linkPersistContext } from '../aiJobPersistence';
import type { AiJobPersistContext } from '../aiJobPersistContext';
import type { ResumeJobContext } from '../resumeDocumentValidators';
import type { salaryJobContextValidator } from '../validators';
import { runsAsFreePreview } from '../freePreview';
import { isSalaryCurrencyAllowed } from '../../../src/lib/salary/config';
import {
  AI_JOB_TYPE_SPECS,
  isAiJobType,
  type AiJobContextRule,
  type AiJobTypeSpec,
} from '../../../src/lib/constants/ai-job-types';
import { countInFlightUses, findIdenticalActiveJob } from './activeJobs';
import { assertUnderFailedJobCap } from './failedAttempts';
import { deleteUnusedImages } from './images';
import { assertUnderResumeExtractCap, checkPrepaidRewrite, startPrepaidRewrite } from './resumeBilling';

export interface CreateJobArgs {
  bridgeSecret?: string;
  type: string;
  systemPrompt: string;
  userMessage: string;
  toolDefinition: string;
  toolChoiceType: string;
  toolChoiceName?: string;
  model: string;
  /** Ignored: no job runs a second model. Kept in the args so an old caller is not refused. */
  fallbackModel?: string;
  maxTokens: number;
  temperature: number;
  imageStorageIds?: Id<'_storage'>[];
  salaryContext?: Infer<typeof salaryJobContextValidator>;
  resumeContext?: ResumeJobContext;
  mcpContext?: string;
  persistContext?: AiJobPersistContext;
}

function assertCallBounds(args: CreateJobArgs): void {
  if (!Number.isInteger(args.maxTokens) || args.maxTokens < 1 || args.maxTokens > 32_768) {
    throw new Error('Invalid maxTokens');
  }
  if (!Number.isFinite(args.temperature) || args.temperature < 0 || args.temperature > 1) {
    throw new Error('Invalid temperature');
  }
  if (args.toolChoiceType !== 'tool' && args.toolChoiceType !== 'any') {
    throw new Error('Invalid toolChoiceType');
  }
}

function violatesRule(rule: AiJobContextRule, present: boolean): boolean {
  return (rule === 'required' && !present) || (rule === 'forbidden' && present);
}

/** The resume and salary contexts the type requires or refuses. */
function assertContextsAllowed(spec: AiJobTypeSpec, args: CreateJobArgs): void {
  if (violatesRule(spec.resumeContext, args.resumeContext !== undefined)) {
    throw new Error('resumeContext is required for resume jobs and invalid elsewhere');
  }
  if (!args.salaryContext) return;
  if (spec.salaryContext === 'forbidden') throw new Error('salaryContext is only valid for salary jobs');
  if (!isSalaryCurrencyAllowed(args.salaryContext.countryCode, args.salaryContext.currencyCode)) {
    throw new Error(
      `Currency ${args.salaryContext.currencyCode} is not supported for market ${args.salaryContext.countryCode}`,
    );
  }
}

/**
 * Start one AI job for the signed-in user (`aiJobs.create`, which checks the
 * bridge secret first). The order is the rule: the account is admitted (authenticated, not blocked), an identical
 * request already running gets that job back (deleting this request's own
 * copies of its images), then every subject the job
 * names must be the user's and free (a busy one refuses), then the quota and
 * caps of the type apply. Only then is the job stored and scheduled.
 */
export async function createJob(ctx: MutationCtx, args: CreateJobArgs): Promise<Id<'aiJobs'>> {
  assertCallBounds(args);
  const type = args.type;
  // A client cannot pass an invented `type` to run AI outside every quota.
  if (!isAiJobType(type)) throw new Error(`Unknown job type: ${type}`);
  const spec: AiJobTypeSpec = AI_JOB_TYPE_SPECS[type];

  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error('Not authenticated');
  const now = Date.now();
  const account = await loadBillingAccount(ctx.db, userId, now);
  // A rewrite paid by its questions job is not charged, so it skips the quota, never auth.
  const prepaidByJobId = args.resumeContext?.prepaidByJobId;
  const billsFeature = spec.quota === 'featureUse' && spec.feature !== undefined && prepaidByJobId === undefined;
  // Only a quota-bearing request lets an allowlisted email past a block, as feature saves do.
  assertNotBlocked(account.userLimits, { allowlisted: billsFeature && account.allowlisted });

  assertContextsAllowed(spec, args);
  if (args.resumeContext?.documentId) {
    const document = await ctx.db.get(args.resumeContext.documentId);
    if (!document || document.userId !== userId) throw new Error('Resume document not found');
  }

  const identical = await findIdenticalActiveJob(ctx, userId, args, now);
  if (identical) {
    // A re-upload of the running job's images is referenced by no row: delete it.
    const running = new Set(identical.imageStorageIds ?? []);
    await deleteUnusedImages(
      ctx,
      userId,
      (args.imageStorageIds ?? []).filter((id) => !running.has(id)),
    );
    return identical._id;
  }

  let prepaid: Doc<'aiJobs'> | null = null;
  if (args.resumeContext && prepaidByJobId) {
    prepaid = await checkPrepaidRewrite(ctx, userId, type, { ...args.resumeContext, prepaidByJobId });
  }
  await assertPersistContextAllowed(ctx, userId, { type, salaryContext: args.salaryContext }, args.persistContext);

  await assertUnderFailedJobCap(ctx, userId, now);
  if (spec.quota === 'dailyCap') await assertUnderResumeExtractCap(ctx, userId, now);
  if (billsFeature && spec.feature) {
    // Every job type billing this feature counts (a pending resumeAssist holds a
    // resumeBuilder slot), and so does every unexpired MCP reservation.
    const inFlight = await countInFlightUses(ctx, userId, spec.feature, now);
    await admitFeatureUse(ctx.db, userId, account, spec.feature, inFlight, now);
  }

  // Re-derive the allowed model server-side instead of trusting args.model.
  // Clamp DOWN only, never up: a request for a premium model is honoured only
  // for a premium-tier user, and a request for a cheap model always stays
  // cheap, so the intentionally-cheap endpoints (extract-job, onboarding) are
  // never upgraded for premium users. Without this a client could call this
  // public mutation with a premium model string and get premium models while
  // consuming only a free quota slot.
  //
  // The comparison is tier-to-tier via the registry, not equality against one
  // premium id. With an equality test, adding a second premium model silently
  // downgrades every premium request to the cheap tier — a correctness failure
  // that looks like a cost saving on the dashboard. An unknown id resolves to
  // the lowest tier, so a forged string is clamped rather than trusted.
  const tier = account.entitlements.modelTier;
  const clampModel = (requested: string): string =>
    tierForModel(requested) === 'sonnet' && tier === 'sonnet' ? modelForTier('sonnet') : modelForTier('haiku');

  const { bridgeSecret: _bridgeSecret, fallbackModel: _fallbackModel, ...jobArgs } = args;
  const jobId = await ctx.db.insert('aiJobs', {
    userId,
    status: 'pending',
    ...jobArgs,
    model: clampModel(args.model),
    // Free plan: the result is cut to its preview when the job completes.
    ...(runsAsFreePreview(type, account) && { freePreview: true }),
    createdAt: now,
    payloadRetentionState: 'active',
  });

  await linkPersistContext(ctx, jobId, args.persistContext);
  if (prepaid) await startPrepaidRewrite(ctx, prepaid, jobId);
  await ctx.scheduler.runAfter(0, internal.aiJob.processJob, { jobId });
  return jobId;
}
