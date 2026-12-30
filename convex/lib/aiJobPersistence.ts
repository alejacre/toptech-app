import type { MutationCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { internal } from '../_generated/api';
import type { AiJobPersistContext, SyncPersistContext } from './aiJobPersistContext';
import type { SelfMapRoleDoc } from './selfMapValidators';
import { requireOwnedJobApplication } from './ownership';
import { liveJobApplicationLink } from './jobApplicationLinks';
import { hasAnalysableAnswers } from './voiceAnalysis';
import { freePreviewRowFields, runsAsFreePreview } from './freePreview';
import { featureTableMap, loadBillingAccount } from './billingHelpers';
import { validateAuthenticatedUser } from './featureHelpers';
import { isActiveAiJob } from './aiJobs/activeJobs';
import { insertCvRoast } from '../cvRoasts';
import { insertSalaryAnalysis } from '../salaryAnalyses';
import { insertLinkedInReview } from '../linkedinReviews';
import { insertMockInterview } from '../mockInterviews';
import { insertCoverLetter } from '../coverLetters';
import { insertJobFitResult } from '../jobFitResults';
import { insertJobApplication } from './jobApplicationWrite';
import type { TitledRecord } from '../sessionTitles';
import { assertSelfMapRefinable, insertSelfMap, refineSelfMap } from '../selfMaps';
import { sanitizeCvRoastAnalysis } from '../../src/lib/ai/utils/sanitize-cv-roast-analysis';
import { prepareLinkedInAnalysisForSave } from '../../src/lib/ai/utils/prepare-linkedin-analysis';
import { AI_JOB_TYPE_SPECS, type AiJobType, type AiJobTitleTable } from '../../src/lib/constants/ai-job-types';
import { withFreePreview } from '../../src/lib/billing/free-preview';
import { DEFAULT_LOCALE } from '../../src/i18n/locales';

/**
 * What each job type that carries a persistContext does on the Convex side:
 * the create-time checks on its context (every id the future row references
 * must belong to the job's user; a busy subject refuses), what `create` links
 * once the job exists, and the feature row inserted from the model's own
 * result: by `completeJob` for a background job, by `persistSyncResult` for a
 * synchronous user-MCP run, through the same `persist`. The route that sends
 * the context is trusted (`aiJobs.create` is bridge-gated), the ids in it are
 * not.
 */

type Result = Record<string, unknown>;
type PersistedType = AiJobPersistContext['feature'];
type ContextOf<K extends PersistedType> = Extract<AiJobPersistContext, { feature: K }>;
/** What `persist` reads besides the result: a job row, or the same fields of a sync run. */
type PersistSource = Pick<Doc<'aiJobs'>, 'userId' | 'freePreview'> & {
  salaryContext?: Doc<'salaryAnalyses'>['formData'];
};
type PersistedJob<K extends PersistedType> = PersistSource & { persistContext: ContextOf<K> };

/** The job types `AI_JOB_TYPE_SPECS` lets carry a persistContext. */
type PersistableJobType = {
  [K in AiJobType]: (typeof AI_JOB_TYPE_SPECS)[K]['persistContext'] extends 'forbidden' ? never : K;
}[AiJobType];
// The validator's variants and the registry must name the same job types.
const persistedTypesMatchRegistry: [PersistedType] extends [PersistableJobType]
  ? [PersistableJobType] extends [PersistedType]
    ? true
    : never
  : never = true;
void persistedTypesMatchRegistry;

interface PersistedRow {
  id: string;
  /** The locale of the generated session title, for types with a `titleTable`. */
  titleLocale?: string;
  /** The analysis as the row stores it, when that differs from the model's result. */
  stored?: Result;
}

interface JobTypeBehaviour<K extends PersistedType> {
  /** Named in the refusal when a type that requires its context comes without it. */
  subject?: string;
  checkCreate?(
    ctx: MutationCtx,
    userId: Id<'users'>,
    job: { salaryContext?: unknown },
    context: ContextOf<K>,
  ): Promise<void>;
  afterCreate?(ctx: MutationCtx, jobId: Id<'aiJobs'>, context: ContextOf<K>): Promise<void>;
  persist(
    ctx: MutationCtx,
    job: PersistedJob<K>,
    result: Result,
    common: { model: string; aiJobId?: Id<'aiJobs'> },
  ): Promise<PersistedRow>;
}

const BEHAVIOUR: { [K in PersistedType]: JobTypeBehaviour<K> } = {
  cvRoast: {
    async persist(ctx, job, result, common) {
      const { feature: _feature, locale, ...fields } = job.persistContext;
      const id = await insertCvRoast(ctx, job.userId, {
        ...fields,
        ...common,
        ...freePreviewRowFields(job, result),
        analysis: sanitizeCvRoastAnalysis(result as Doc<'cvRoasts'>['analysis']),
      });
      return { id, titleLocale: locale };
    },
  },
  salary: {
    async checkCreate(_ctx, _userId, job) {
      if (!job.salaryContext) throw new Error('A salary persistContext requires salaryContext');
    },
    async persist(ctx, job, result, common) {
      const id = await insertSalaryAnalysis(ctx, job.userId, {
        formData: job.salaryContext!,
        analysis: result as Doc<'salaryAnalyses'>['analysis'],
        jobApplicationId: job.persistContext.jobApplicationId,
        ...common,
      });
      return { id, titleLocale: job.persistContext.locale ?? job.salaryContext?.locale };
    },
  },
  linkedin: {
    async persist(ctx, job, result, common) {
      const context = job.persistContext;
      const analysis = prepareLinkedInAnalysisForSave(result, context);
      const id = await insertLinkedInReview(ctx, job.userId, {
        hasScreenshot: context.hasImages,
        profileData: { hasPhoto: context.hasImages, hasBanner: context.hasImages, targetRole: context.targetRole },
        analysis: analysis as Doc<'linkedinReviews'>['analysis'],
        ...common,
        ...freePreviewRowFields(job, result),
      });
      return { id, titleLocale: context.locale, stored: analysis };
    },
  },
  mockInterviewVoice: {
    subject: 'voice session',
    async checkCreate(ctx, userId, _job, context) {
      // One analysis per finished call, on the server-stored transcript.
      const session = await ctx.db.get(context.voiceSessionId);
      if (!session || session.userId !== userId) throw new Error('Voice session not found');
      if (!hasAnalysableAnswers(session)) throw new Error('Voice session has nothing to analyse');
      if (session.mockInterviewId) throw new Error('Voice session already analysed');
      const previous = session.analysisJobId ? await ctx.db.get(session.analysisJobId) : null;
      if (previous && isActiveAiJob(previous)) throw new Error('Voice session analysis already running');
    },
    async afterCreate(ctx, jobId, context) {
      await ctx.db.patch(context.voiceSessionId, { analysisJobId: jobId });
    },
    async persist(ctx, job, result, common) {
      const context = job.persistContext;
      const session = await ctx.db.get(context.voiceSessionId);
      if (!session || session.userId !== job.userId) throw new Error('Voice session not found');
      const id = await insertMockInterview(ctx, job.userId, {
        company: session.company,
        companyName: session.companyName,
        question: session.role,
        questionCategory: session.interviewType,
        userResponse: '',
        responseMethod: 'voice',
        feedbackLevel: 'honest',
        seniorityLevel: session.seniority,
        analysis: result as Doc<'mockInterviews'>['analysis'],
        format: 'voice',
        voiceSessionId: session._id,
        transcript: session.transcript,
        durationSeconds: session.usedSeconds,
        interviewType: session.interviewType,
        language: session.language,
        role: session.role,
        ...(session.coachTips?.length && { coachTips: session.coachTips }),
        jobApplicationId:
          context.jobApplicationId ?? (await liveJobApplicationLink(ctx, job.userId, session.jobApplicationId)),
        ...common,
      });
      await ctx.db.patch(session._id, { mockInterviewId: id });
      return { id, titleLocale: context.locale };
    },
  },
  coverLetter: {
    async persist(ctx, job, result, common) {
      const { feature: _feature, ...fields } = job.persistContext;
      const letter = result as { letter: string; keyMatches: string[]; suggestions: string[] };
      const id = await insertCoverLetter(ctx, job.userId, {
        ...fields,
        letter: letter.letter,
        keyMatches: letter.keyMatches,
        suggestions: letter.suggestions,
        ...common,
      });
      return { id };
    },
  },
  jobFit: {
    async persist(ctx, job, result, common) {
      const fit = result as Omit<Parameters<typeof insertJobFitResult>[2], 'jobApplicationId'>;
      const id = await insertJobFitResult(ctx, job.userId, {
        jobApplicationId: job.persistContext.jobApplicationId,
        overallScore: fit.overallScore,
        recommendation: fit.recommendation,
        recommendationReasoning: fit.recommendationReasoning,
        dimensions: fit.dimensions,
        gaps: fit.gaps,
        strengths: fit.strengths,
        ...common,
      });
      return { id };
    },
  },
  selfMapping: {
    async persist(ctx, job, result, common) {
      const id = await insertSelfMap(ctx, job.userId, {
        preferences: job.persistContext.preferences,
        locale: job.persistContext.locale,
        roles: (result as { roles: SelfMapRoleDoc[] }).roles,
        model: common.model,
        aiJobId: jobIdOf(common),
      });
      return { id };
    },
  },
  selfMappingRefine: {
    subject: 'self map',
    async checkCreate(ctx, userId, _job, context) {
      await assertSelfMapRefinable(ctx, userId, context.selfMapId, context.discarded);
    },
    async persist(ctx, job, result, common) {
      const id = await refineSelfMap(ctx, job.userId, job.persistContext.selfMapId, {
        discarded: job.persistContext.discarded,
        roles: (result as { roles: SelfMapRoleDoc[] }).roles,
        model: common.model,
        aiJobId: jobIdOf(common),
      });
      return { id };
    },
  },
};

/** Self maps keep the job that wrote them; only a job (never a sync run) persists one. */
function jobIdOf(common: { aiJobId?: Id<'aiJobs'> }): Id<'aiJobs'> {
  if (!common.aiJobId) throw new Error('A self map is only saved from its AI job');
  return common.aiJobId;
}

function behaviourOf<K extends PersistedType>(feature: K): JobTypeBehaviour<K> {
  return BEHAVIOUR[feature] as JobTypeBehaviour<K>;
}

/**
 * Create-time rule for a job's persistContext: present when its type requires
 * one, of its own type, every referenced id the user's own, and the type's own
 * checks (a busy subject refuses).
 */
export async function assertPersistContextAllowed(
  ctx: MutationCtx,
  userId: Id<'users'>,
  job: { type: AiJobType; salaryContext?: unknown },
  context: AiJobPersistContext | undefined,
): Promise<void> {
  const rule = AI_JOB_TYPE_SPECS[job.type].persistContext;
  if (!context) {
    if (rule === 'required') {
      const subject = behaviourOf(job.type as PersistedType).subject ?? 'context';
      throw new Error(`${job.type} jobs require their ${subject}`);
    }
    return;
  }
  if (context.feature !== job.type) throw new Error('persistContext does not match the job type');
  if ('jobApplicationId' in context) await requireOwnedJobApplication(ctx, userId, context.jobApplicationId);
  await behaviourOf(context.feature).checkCreate?.(ctx, userId, job, context as never);
}

/** What a new job's context links to the job (the voice session its analysis belongs to). */
export async function linkPersistContext(
  ctx: MutationCtx,
  jobId: Id<'aiJobs'>,
  context: AiJobPersistContext | undefined,
): Promise<void> {
  if (context) await behaviourOf(context.feature).afterCreate?.(ctx, jobId, context as never);
}

/**
 * The context without a link to an application deleted while the run went
 * on: the result is saved without it. An application that exists stays in the
 * context, so the ownership check still refuses someone else's. Job Fit keeps
 * its link whatever happens (its required link waits for a schema change, see
 * `lib/jobApplicationLinks.ts`).
 */
async function withoutDeletedJobLink<C extends AiJobPersistContext>(ctx: MutationCtx, context: C): Promise<C> {
  if (context.feature === 'jobFit' || !('jobApplicationId' in context) || !context.jobApplicationId) return context;
  // Only a jobApplications id whose row is gone is dropped; any other id stays for the ownership check to refuse.
  const id = ctx.db.normalizeId('jobApplications', context.jobApplicationId);
  if (!id || (await ctx.db.get(id))) return context;
  return { ...context, jobApplicationId: undefined };
}

/** Insert the feature row through its type's `persist`, then schedule its session title. */
async function persistRow(
  ctx: MutationCtx,
  source: PersistSource & { persistContext: AiJobPersistContext },
  result: Result,
  common: { model: string; aiJobId?: Id<'aiJobs'> },
): Promise<PersistedRow> {
  const persistContext = await withoutDeletedJobLink(ctx, source.persistContext);
  const feature = persistContext.feature;
  const row = await behaviourOf(feature).persist(ctx, { ...source, persistContext } as never, result, common);
  const titleTable: AiJobTitleTable | undefined = (AI_JOB_TYPE_SPECS[feature] as { titleTable?: AiJobTitleTable })
    .titleTable;
  // Session titles are optional, so they are generated after the row commits.
  if (titleTable) {
    await ctx.scheduler.runAfter(0, internal.sessionTitles.generate, {
      record: { table: titleTable, id: row.id } as TitledRecord,
      locale: row.titleLocale ?? DEFAULT_LOCALE,
    });
  }
  return row;
}

/**
 * Insert the feature row for a job's first completion and return its id. Runs
 * inside `completeJob`, so the insert and the job's terminal write commit or
 * fail together: a job never completes without its row, and the row's analysis
 * is always the job's own result. Quota was enforced when the job was created
 * (active jobs count against the limit), so it is not re-checked here.
 */
export async function persistAiJobResult(
  ctx: MutationCtx,
  job: Doc<'aiJobs'> & { persistContext: AiJobPersistContext },
  result: Result,
  modelUsed: string,
): Promise<string> {
  return (await persistRow(ctx, job, result, { model: modelUsed, aiJobId: job._id })).id;
}

/**
 * Persist a synchronous user-MCP run (`aiJob.runSyncAndSave`) the way
 * `completeJob` persists a job: the caller is admitted (signed in, not
 * blocked, under the plan limit), every id in the context must be theirs, a
 * Free-plan account gets only the preview, and the row is inserted from the
 * model's own result in this one transaction. Returns the row id, what the
 * caller may show (the stored analysis, cut for a preview account) and the
 * application a new-posting Job Fit created.
 */
export async function persistSyncResult(
  ctx: MutationCtx,
  run: {
    persistContext: SyncPersistContext;
    salaryContext?: Doc<'salaryAnalyses'>['formData'];
    result: Result;
    modelUsed: string;
  },
): Promise<{ resultId: string; result: Result; jobApplicationId?: Id<'jobApplications'> }> {
  const type = run.persistContext.feature;
  const userId = await validateAuthenticatedUser(ctx, featureTableMap[type]);
  let persistContext: AiJobPersistContext;
  let jobApplicationId: Id<'jobApplications'> | undefined;
  if ('newApplication' in run.persistContext) {
    // Same path as jobApplications.create: trim and length limits, the first
    // statusHistory entry and the jobApplication achievement.
    jobApplicationId = await insertJobApplication(ctx, userId, 'saved', run.persistContext.newApplication);
    persistContext = { feature: 'jobFit', jobApplicationId };
  } else {
    persistContext = await withoutDeletedJobLink(ctx, run.persistContext);
  }
  await assertPersistContextAllowed(ctx, userId, { type, salaryContext: run.salaryContext }, persistContext);

  const freePreview = runsAsFreePreview(type, await loadBillingAccount(ctx.db, userId));
  const result = freePreview ? (withFreePreview(type, run.result) as Result) : run.result;
  const row = await persistRow(ctx, { userId, freePreview, salaryContext: run.salaryContext, persistContext }, result, {
    model: run.modelUsed,
  });
  return { resultId: row.id, result: row.stored ?? result, ...(jobApplicationId && { jobApplicationId }) };
}
