import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { jsonResult, errorResult, runTool, registerQueryTool } from '../tool-helpers';
import { userPrincipal, type McpPrincipalContext } from '../principal';
import { appUrl } from '@/lib/oauth/origin';
import { callInternalAction } from '@/lib/oauth/server';
import { resolveModelForUser } from '@/lib/constants/api';
import { BRUTALITY_LEVELS } from '@/lib/constants/form-options';
import type { ModelTier } from '@/lib/constants/ai-models';
import type { AiJobParams, SalaryInsightsResponse } from '@/lib/ai/client';
import {
  buildCVRoastJobParams,
  buildSalaryJobParams,
  buildLinkedInProfileJobParams,
  buildCoverLetterJobParams,
  buildResumeJobParams,
  buildJobFitJobParams,
} from '@/lib/ai/client';
import { buildRoastData } from '@/lib/api/resume-builder-utils';
import { RESUME_BUILDER_LOCALES } from '@/lib/ai/prompts/resume-builder-prompts';
import { loadLatestCvText } from '@/lib/resume/latest-cv-text';
import { fetchProfileBlocks, fetchProfileContext } from '@/lib/api/profile-utils';
import { loadJobFitForApplication } from '@/lib/api/job-fit-context';
import { isoDate, parseIsoDate } from './iso-date';
import { api, internal } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import type { AiJobPersistContext, SyncPersistContext } from '../../../../convex/lib/aiJobPersistContext';
import {
  CLEARABLE_JOB_APPLICATION_FIELDS,
  JOB_APPLICATION_CHANNELS,
  JOB_APPLICATION_TEXT_LIMITS as LIMITS,
  OFFERED_JOB_APPLICATION_STATUSES as JOB_STATUSES,
  type ClearableJobApplicationField,
} from '../../../../convex/lib/jobApplicationValidation';
import {
  CURRENCY_CODES,
  PAY_PERIODS,
  SALARY_COUNTRY_CODES,
  SALARY_LOCALES,
  getDefaultCurrencyCode,
  isSalaryCurrencyAllowed,
} from '@/lib/salary/config';
import { formatSalaryAmount, formatSalaryRange } from '@/lib/salary/format';
import { registerResumeDocumentTools, resumeDocumentFinalizers, resumeMcpContextSchema } from './resume-document-tools';
import { registerSelfMappingTools, selfMappingFinalizers, selfMappingMcpContextSchema } from './self-mapping-tools';
import { registerDailyOffersTools } from './daily-offers-tools';
import { JOB_SEARCH_POLL_TOOL, jobSearchFinalizers, registerJobSearchTools } from './job-search-tools';
import { registerResumeExtraTools, resumeExtraFinalizers, resumeExtraMcpContextSchema } from './resume-extra-tools';
import {
  JobFinalizerRegistry,
  billedJobFinalizer,
  registerJobPollTool,
  savedResultIdOf,
  trackFeatureEvent,
} from './job-finalizers';
import { registerCoachingPrivacyTools } from './coaching-privacy-tools';
import { registerResultsTools } from './results-tools';

/**
 * `user`-scope MCP tools run as the token's OWN user. Most short analyses still execute
 * inline; CV Roast and Resume Builder use persisted aiJobs because their model
 * calls can exceed the MCP route deadline. `get_ai_job_result` completes the
 * handoff into the feature table idempotently.
 */

const locale = z.enum(SALARY_LOCALES).default('es');
const resumeLocale = z.enum(RESUME_BUILDER_LOCALES).default('es');
const storedResumeLocale = z.enum(RESUME_BUILDER_LOCALES);

const cvRoastContextSchema = z.object({
  version: z.literal(1),
  feature: z.literal('cvRoast'),
  cvContent: z.string(),
  brutalityLevel: z.enum(BRUTALITY_LEVELS),
  targetRole: z.string().optional(),
  company: z.string().optional(),
  jobDescription: z.string().optional(),
});
const resumeBuilderContextSchema = z.object({
  version: z.literal(1),
  feature: z.literal('resumeBuilder'),
  roastId: z.string(),
  locale: storedResumeLocale,
});

/**
 * Every job type the user MCP enqueues, with how its result is finished. Both
 * polling tools dispatch through it; enqueue reads each type's funnel feature
 * from it.
 */
export const USER_JOB_FINALIZERS = new JobFinalizerRegistry()
  .register(
    billedJobFinalizer<z.infer<typeof cvRoastContextSchema>>({
      jobType: 'cvRoast',
      startedBy: ['run_cv_roast'],
      contextSchema: cvRoastContextSchema,
      // completeJob persisted the roast from this job's result.
      complete: async (job, _context, result) => {
        const resultId = savedResultIdOf(job);
        if (!resultId) return errorResult('AI job completed without a saved CV analysis.');
        return { resultId, response: { id: resultId, analysis: result } };
      },
    }),
  )
  .register(
    billedJobFinalizer<z.infer<typeof resumeBuilderContextSchema>>({
      jobType: 'resumeBuilder',
      startedBy: ['run_resume_builder'],
      contextSchema: resumeBuilderContextSchema,
      // The row is built in Convex from the job's own result.
      complete: async (job, context, result, { client, typedJobId }) => {
        const resultId =
          savedResultIdOf(job) ??
          (await userMutation(client, internal.generatedResumes.saveFromJobForUser, {
            aiJobId: typedJobId,
            roastId: context.roastId as Id<'cvRoasts'>,
            locale: context.locale,
          }));
        return { resultId, response: { id: resultId, ...result } };
      },
    }),
  );
for (const finalizer of [
  ...resumeDocumentFinalizers,
  ...resumeExtraFinalizers,
  ...selfMappingFinalizers,
  ...jobSearchFinalizers,
]) {
  USER_JOB_FINALIZERS.register(finalizer);
}

type AsyncMcpContext =
  | z.infer<typeof cvRoastContextSchema>
  | z.infer<typeof resumeBuilderContextSchema>
  | z.infer<typeof resumeMcpContextSchema>
  | z.infer<typeof selfMappingMcpContextSchema>
  | z.infer<typeof resumeExtraMcpContextSchema>;

/**
 * Call an internal feature save as the token's user. The saves are internal so
 * no browser can persist an analysis it wrote itself; this deploy-key client
 * impersonates the user, so their auth, quota and ownership checks still run.
 */
function userMutation<M extends FunctionReference<'mutation', 'internal'>>(
  client: ConvexHttpClient,
  ref: M,
  args: FunctionArgs<M>,
): Promise<FunctionReturnType<M>> {
  const c = client as unknown as { mutation: (r: M, a: FunctionArgs<M>) => Promise<FunctionReturnType<M>> };
  return c.mutation(ref, args);
}

/** What an inline run_* tool gets back once Convex saved its result. */
interface SavedRun {
  /** The feature row's id. */
  id: string;
  /** What the row stores (cut to the preview for a Free-plan account). */
  result: Record<string, unknown>;
  /** The application a new-posting Job Fit created. */
  jobApplicationId?: Id<'jobApplications'>;
}

/**
 * Shared pipeline for every inline run_* tool: atomically reserve quota before
 * calling the model, run it and persist its result inside Convex
 * (`aiJob.runSyncAndSave`, the feature-row path background jobs use), and only
 * then record completion. The short-lived reservation is always released and
 * expires server-side if the route is terminated before finally runs.
 */
async function runFeature(
  client: ConvexHttpClient,
  buildParams: () => AiJobParams,
  persistContext: SyncPersistContext,
  respond: (saved: SavedRun) => CallToolResult,
): Promise<CallToolResult> {
  const feature = persistContext.feature;
  const { reservationId, modelTier } = await client.mutation(api.aiUsageReservations.reserve, { feature });
  const { model } = resolveModelForUser({ modelTier });
  await trackFeatureEvent(client, feature, 'started');
  try {
    const params = buildParams();
    const saved = await callInternalAction(client, internal.aiJob.runSyncAndSave, {
      params: { ...params, type: feature, model },
      persistContext,
    });
    const response = respond({
      id: saved.resultId,
      result: saved.result as Record<string, unknown>,
      jobApplicationId: saved.jobApplicationId,
    });
    await trackFeatureEvent(client, feature, 'completed');
    return response;
  } catch (err) {
    await trackFeatureEvent(client, feature, 'error');
    throw err;
  } finally {
    if (reservationId) {
      await client.mutation(api.aiUsageReservations.release, { reservationId }).catch(() => {});
    }
  }
}

/**
 * Enqueue a long-running user-MCP feature through the same durable aiJobs
 * lifecycle as the web app. aiJobs.create enforces quota and counts active jobs,
 * so no short-lived reservation is needed while the background action runs.
 */
async function enqueueMcpFeature(
  client: ConvexHttpClient,
  jobType: AsyncMcpContext['feature'],
  /** Job params, or a builder when the prompt depends on the user's model tier. */
  params: AiJobParams | ((tier: ModelTier) => AiJobParams),
  context: AsyncMcpContext,
  persistContext?: AiJobPersistContext,
): Promise<CallToolResult> {
  const feature = USER_JOB_FINALIZERS.featureOf(jobType)!;
  try {
    const entitlements = await client.query(api.billing.getMyEntitlements, {});
    const { model, tier } = resolveModelForUser(entitlements);
    const jobId = await client.mutation(api.aiJobs.create, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      type: jobType,
      ...(typeof params === 'function' ? params(tier) : params),
      model,
      mcpContext: JSON.stringify(context),
      ...(persistContext && { persistContext }),
    });
    await trackFeatureEvent(client, feature, 'started');
    return jsonResult({
      jobId,
      status: 'pending',
      nextTool: 'get_ai_job_result',
      pollAfterSeconds: 5,
    });
  } catch (err) {
    await trackFeatureEvent(client, feature, 'error');
    throw err;
  }
}

/** Optional link to one of the caller's tracked applications, as the web forms send it. */
const jobApplicationIdInput = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe(
    'Optional: one of your tracked job applications (list_my_job_applications). The result is attached to it, as in the app.',
  );

const APPLICATION_NOT_FOUND = 'Job application not found. Use list_my_job_applications to see yours.';

/**
 * Refuse an application the caller does not own before any quota or AI is
 * spent. `getById` is owner-scoped; the Convex save re-checks ownership.
 */
async function foreignApplication(client: ConvexHttpClient, jobApplicationId: string | undefined): Promise<boolean> {
  if (!jobApplicationId) return false;
  const job = await client.query(api.jobApplications.getById, { id: jobApplicationId as Id<'jobApplications'> });
  return !job;
}

/**
 * The handler of a tool whose input may link a tracked application: it only
 * runs, with the user's client, once the link is known to be the caller's own.
 */
function linkedToOwnApplication<I extends { jobApplicationId?: string }>(
  p: McpPrincipalContext,
  run: (input: I, client: ConvexHttpClient) => Promise<CallToolResult>,
): (input: I) => Promise<CallToolResult> {
  return (input) =>
    runTool(async () => {
      const client = p.userClient();
      if (await foreignApplication(client, input.jobApplicationId)) return errorResult(APPLICATION_NOT_FOUND);
      return run(input, client);
    });
}

export function registerUserFeatureTools(server: McpServer, p: McpPrincipalContext = userPrincipal): void {
  registerSalary(server, p);
  registerLinkedIn(server, p);
  registerCoverLetter(server, p);
  registerCvRoast(server, p);
  registerResumeBuilder(server, p);
  registerAsyncJobResult(server, p);
  registerJobFit(server, p);
  registerMockInterview(server);
  registerReadTools(server, p);
  registerJobTrackerTools(server, p);
  registerResumeDocumentTools(server, { ...p, enqueue: enqueueMcpFeature });
  registerSelfMappingTools(server, { ...p, enqueue: enqueueMcpFeature });
  registerDailyOffersTools(server, p);
  registerJobSearchTools(server, p);
  registerResumeExtraTools(server, { ...p, enqueue: enqueueMcpFeature });
  registerCoachingPrivacyTools(server, p);
  registerResultsTools(server, p);
}

const WORK_MODES = ['remote', 'hybrid', 'onsite'] as const;

// ─── salary ──────────────────────────────────────────────────────────

function registerSalary(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'run_salary_analysis',
    {
      title: 'Salary radar',
      description:
        'Market salary range for a role and location, the figure to ask for and negotiation scripts. Use when the user has an offer, an interview coming, or asks what to ask for. Next: run_cover_letter or run_mock_interview for that job. Counts one `salary` use.',
      inputSchema: {
        role: z.string().trim().min(1).max(200),
        companyOrSector: z.string().max(200).optional(),
        location: z
          .string()
          .max(100)
          .optional()
          .describe('Optional city or region used only to refine the selected salary market.'),
        yearsExperience: z.number().min(0).max(50),
        level: z.enum(['junior', 'mid', 'senior', 'staff', 'manager', 'principal', 'director']).default('senior'),
        workMode: z.enum(WORK_MODES).default('hybrid'),
        countryCode: z
          .enum(SALARY_COUNTRY_CODES)
          .default('ES')
          .describe('ISO country code for the salary market. Independent from response language.'),
        currencyCode: z.enum(CURRENCY_CODES).optional().describe('Currency used for every monetary value.'),
        payPeriod: z.enum(PAY_PERIODS).default('annual').describe('Unit for currentSalary and every returned range.'),
        currentSalary: z
          .number()
          .min(0)
          .max(1_000_000_000)
          .optional()
          .describe('Current fixed base pay, excluding bonus and equity, in the selected currency and pay period.'),
        jobDescription: z.string().max(10000).optional(),
        jobApplicationId: jobApplicationIdInput,
        locale,
      },
    },
    linkedToOwnApplication(p, async (input, client) => {
      const currencyCode = input.currencyCode ?? getDefaultCurrencyCode(input.countryCode);
      if (!isSalaryCurrencyAllowed(input.countryCode, currencyCode)) {
        throw new Error(`Currency ${currencyCode} is not supported for market ${input.countryCode}`);
      }
      // Same personalization as /api/salary-insights.
      const profileContext = await fetchProfileContext({ convex: client }, input.locale);
      return runFeature(
        client,
        () =>
          buildSalaryJobParams(
            {
              role: input.role,
              companyOrSector: input.companyOrSector ?? '',
              location: input.location ?? '',
              yearsExperience: input.yearsExperience,
              level: input.level,
              workMode: input.workMode,
              countryCode: input.countryCode,
              currencyCode,
              payPeriod: input.payPeriod,
              currentSalary: input.currentSalary,
              jobDescription: input.jobDescription,
              locale: input.locale,
            },
            profileContext || undefined,
          ),
        // The form data the row stores is the params' salaryContext.
        {
          feature: 'salary',
          jobApplicationId: input.jobApplicationId as Id<'jobApplications'> | undefined,
          locale: input.locale,
        },
        ({ id, result: analysis }) => {
          const typedAnalysis = analysis as unknown as SalaryInsightsResponse;
          const formatOptions = {
            countryCode: input.countryCode,
            currencyCode,
            payPeriod: input.payPeriod,
            locale: input.locale,
          };
          return jsonResult({
            id,
            countryCode: input.countryCode,
            currencyCode,
            payPeriod: input.payPeriod,
            locale: input.locale,
            analysis,
            display: {
              baseRange: formatSalaryRange(typedAnalysis.baseRange, formatOptions),
              medianBaseSalary: formatSalaryAmount(typedAnalysis.baseRange.median, formatOptions),
              totalCompRange: formatSalaryRange(typedAnalysis.totalCompRange, formatOptions),
              ...(input.currentSalary !== undefined && {
                currentBaseSalary: formatSalaryAmount(input.currentSalary, formatOptions),
              }),
            },
          });
        },
      );
    }),
  );
}

// ─── linkedin ────────────────────────────────────────────────────────

function registerLinkedIn(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'run_linkedin_review',
    {
      title: 'LinkedIn profile review',
      description:
        'Review a LinkedIn profile from its pasted text for a target role: score, copy-ready headline/About/experience rewrites, keywords, quick wins. Use when the user wants recruiters to find them. Photo and banner are not judged from text. Next: run_cv_roast so the CV matches the new headline. Counts one `linkedin` use.',
      inputSchema: {
        profileText: z
          .string()
          .trim()
          .min(50)
          .max(50000)
          .describe('Full LinkedIn profile text (About, Experience, etc.)'),
        targetRole: z.string().max(200).optional(),
        locale,
      },
    },
    (input) =>
      runTool(async () => {
        const client = p.userClient();
        // Same personalization as /api/analyze-linkedin.
        const profileContext = await fetchProfileContext({ convex: client }, input.locale);
        return runFeature(
          client,
          () =>
            buildLinkedInProfileJobParams({
              pdfContent: input.profileText,
              targetRole: input.targetRole,
              locale: input.locale,
              profileContext: profileContext || undefined,
            }),
          // Text-first: the tool never takes a screenshot, so the review is saved
          // without one, and the sanitizer is told so, which stops a model from
          // contradicting it with an invented visual verdict.
          {
            feature: 'linkedin',
            hasImages: false,
            profileText: input.profileText,
            ...(input.targetRole && { targetRole: input.targetRole }),
            locale: input.locale,
          },
          ({ id, result: analysis }) => jsonResult({ id, analysis }),
        );
      }),
  );
}

// ─── cover letter ────────────────────────────────────────────────────

function registerCoverLetter(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'run_cover_letter',
    {
      title: 'Cover letter generator',
      description:
        'Cover letter for one posting, built only from the CV text you pass. Use when the user is applying to a specific job; without CV text it cannot claim experience. Next: run_mock_interview for that company. Counts one `coverLetter` use.',
      inputSchema: {
        company: z.string().trim().min(1).max(200),
        role: z.string().trim().min(1).max(200),
        jobDescription: z.string().max(10000).optional(),
        cvContent: z.string().max(30000).optional(),
        tone: z.enum(['professional', 'enthusiastic', 'concise', 'creative']).default('professional'),
        jobApplicationId: jobApplicationIdInput,
        locale,
      },
    },
    linkedToOwnApplication(p, async (input, client) => {
      // Same personalization as /api/generate-cover-letter.
      const profileContext = await fetchProfileContext({ convex: client }, input.locale);
      return runFeature(
        client,
        () =>
          buildCoverLetterJobParams(
            {
              company: input.company,
              role: input.role,
              jobDescription: input.jobDescription ?? '',
              cvContent: input.cvContent ?? '',
              tone: input.tone,
              locale: input.locale,
            },
            profileContext || undefined,
          ),
        {
          feature: 'coverLetter',
          company: input.company,
          role: input.role,
          jobDescription: input.jobDescription,
          cvContent: input.cvContent,
          tone: input.tone,
          locale: input.locale,
          jobApplicationId: input.jobApplicationId as Id<'jobApplications'> | undefined,
        },
        ({ id, result }) => jsonResult({ id, ...result }),
      );
    }),
  );
}

// ─── cv roast ────────────────────────────────────────────────────────

function registerCvRoast(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'run_cv_roast',
    {
      title: 'CV roast',
      description:
        'CV analysis: ATS score, what is costing interviews, section rewrites and quick wins; pass jobDescription to check it against a posting. Use first when the user shares a CV. Returns a jobId; poll get_ai_job_result until completed. Next: extract_resume_document to edit it in Mi CV, or run_job_fit for a posting. Counts one `cvRoast` use when persisted.',
      inputSchema: {
        cvContent: z.string().trim().min(1).max(50000).describe('Full CV text.'),
        brutalityLevel: z.enum(BRUTALITY_LEVELS).default('brutal'),
        targetRole: z.string().max(200).optional(),
        company: z.string().max(200).optional(),
        jobDescription: z.string().max(10000).optional(),
        jobApplicationId: jobApplicationIdInput,
        locale,
      },
    },
    linkedToOwnApplication(p, async (input, client) => {
      // Same blocks as /api/roast-cv: the profile personalizes, the confirmed facts ground the output gate.
      const profile = await fetchProfileBlocks({ convex: client }, input.locale);
      const params = (modelTier: ModelTier) =>
        buildCVRoastJobParams({
          cvContent: input.cvContent,
          brutalityLevel: input.brutalityLevel,
          targetRole: input.targetRole,
          cvImage: null,
          locale: input.locale,
          company: input.company,
          jobDescription: input.jobDescription,
          profileContext: profile.profileContext || undefined,
          confirmedFacts: profile.confirmedFacts || undefined,
          modelTier,
        });
      const roast = {
        cvContent: input.cvContent,
        brutalityLevel: input.brutalityLevel,
        targetRole: input.targetRole,
        company: input.company,
        jobDescription: input.jobDescription,
      };
      // completeJob persists the roast; get_ai_job_result only reports it.
      return enqueueMcpFeature(
        client,
        'cvRoast',
        params,
        { version: 1, feature: 'cvRoast', ...roast },
        {
          feature: 'cvRoast',
          ...roast,
          jobApplicationId: input.jobApplicationId as Id<'jobApplications'> | undefined,
          locale: input.locale,
        },
      );
    }),
  );
}

// ─── resume builder (depends on a prior cv_roast) ──────────────────────

function registerResumeBuilder(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'run_resume_builder',
    {
      title: 'Resume builder (deprecated)',
      description:
        'Deprecated: builds the old one-shot resume from an existing CV roast. Prefer extract_resume_document (Mi CV), which replaces it. Use the final roast id returned by get_ai_job_result after run_cv_roast. Returns a jobId; poll get_ai_job_result until completed.',
      inputSchema: {
        roastId: z.string().min(1).describe('The final roast id returned by get_ai_job_result (or list_my_cv_roasts).'),
        locale: resumeLocale,
      },
    },
    (input) =>
      runTool(async () => {
        const client = p.userClient();
        const roast = await client.query(api.cvRoasts.getById, { id: input.roastId as Id<'cvRoasts'> });
        if (!roast) {
          return errorResult(
            'CV roast not found. Complete run_cv_roast through get_ai_job_result and pass the final roast id.',
          );
        }

        const params = buildResumeJobParams(
          {
            cvText: roast.cvContent,
            roast: buildRoastData(roast),
            ...(roast.company || roast.targetRole || roast.jobDescription
              ? {
                  jobContext: {
                    company: roast.company ?? '',
                    role: roast.targetRole ?? '',
                    ...(roast.jobDescription && { jobDescription: roast.jobDescription }),
                  },
                }
              : {}),
          },
          input.locale,
        );
        return enqueueMcpFeature(client, 'resumeBuilder', params, {
          version: 1,
          feature: 'resumeBuilder',
          roastId: input.roastId,
          locale: input.locale,
        });
      }),
  );
}

// ─── asynchronous MCP AI result handoff ──────────────────────────────

function registerAsyncJobResult(server: McpServer, p: McpPrincipalContext): void {
  registerJobPollTool(server, p, USER_JOB_FINALIZERS, 'get_ai_job_result', {
    title: 'Get an AI job result',
    description: `Check a job returned by ${USER_JOB_FINALIZERS.startersFor('get_ai_job_result').join(', ')}. Poll until completed; the first completed read persists the durable feature result (roast, legacy resume or Mi CV document) or returns the assist proposals or questions.`,
    jobId: z.string().min(1).describe('The aiJobs id returned by a long-running run_* tool.'),
  });
  registerJobPollTool(server, p, USER_JOB_FINALIZERS, 'get_job_search_ai_result', JOB_SEARCH_POLL_TOOL);
}

// ─── job fit (an existing application, or a new one) ───────────────────

const NO_CV = 'No CV found. Pass the CV text as candidateProfile, or create a CV in Mi CV or run CV Roast first.';

function registerJobFit(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'run_job_fit',
    {
      title: 'Job fit score',
      description:
        "Score the fit between the user's CV and one posting (5 weighted dimensions, strengths, gaps, apply/skip). Use when the user asks whether to apply. Pass jobApplicationId to score an application they already track (its posting, as in the app), or company, role and jobDescription to create a new application. Needs a CV: with jobApplicationId it uses the CV saved for it in TOPTECH (Mi CV or CV Roast), as in the app, and candidateProfile is ignored; for a new application pass candidateProfile or have one saved; refuses otherwise. Next: close the top gap with assist_resume_field, then run_cover_letter. Counts one `jobFit` use.",
      inputSchema: {
        jobApplicationId: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe('One of your tracked applications (list_my_job_applications); scored with its own posting.'),
        // The tracker's own rule (trim, required, its length limits), so a value the
        // save would refuse is refused here, before quota is reserved and the AI runs.
        company: z.string().trim().min(1).max(LIMITS.company).optional(),
        role: z.string().trim().min(1).max(LIMITS.role).optional(),
        // Trim first, so whitespace-only text fails min() instead of spending a
        // jobFit use on the AI call.
        jobDescription: z.string().trim().min(1).max(10000).optional(),
        candidateProfile: z
          .string()
          .trim()
          .min(50)
          .max(30000)
          .optional()
          .describe(
            'Candidate CV text, for a new application only (ignored with jobApplicationId). Optional when the user has a CV saved in TOPTECH (Mi CV or a CV Roast).',
          ),
        locale,
      },
    },
    (input) =>
      runTool(async () => {
        const client = p.userClient();

        if (input.jobApplicationId) {
          // Same inputs as /api/job-fit: the application's posting and facts, its CV, profile and preferences.
          const fit = await loadJobFitForApplication(
            { convex: client },
            { jobApplicationId: input.jobApplicationId, locale: input.locale },
          );
          if (!fit.ok) {
            return errorResult(
              {
                not_found: APPLICATION_NOT_FOUND,
                no_description:
                  'This job application has no job description. Add it with update_job_application first.',
                no_cv: NO_CV,
              }[fit.code],
            );
          }
          return runFeature(
            client,
            () => fit.params,
            { feature: 'jobFit', jobApplicationId: fit.job._id },
            ({ id, result }) => jsonResult({ id, jobApplicationId: fit.job._id, ...result }),
          );
        }

        const { company, role, jobDescription } = input;
        if (!company || !role || !jobDescription) {
          return errorResult('Pass jobApplicationId, or company, role and jobDescription to create a new application.');
        }
        const [profileContext, savedCv, selfMap] = await Promise.all([
          fetchProfileContext({ convex: client }, input.locale),
          input.candidateProfile ? Promise.resolve(null) : loadLatestCvText(client),
          // Same source as the web route: what the user said they want, for culture and pay fit.
          client.query(api.selfMaps.getLatest, {}),
        ]);
        const candidateCv = input.candidateProfile ?? savedCv;
        // A fit score without a CV is a guess: refuse before spending a use.
        if (!candidateCv) return errorResult(NO_CV);

        return runFeature(
          client,
          () =>
            buildJobFitJobParams({
              jobDescription,
              company,
              role,
              locale: input.locale,
              profileContext: profileContext || undefined,
              candidateCv,
              preferences: selfMap?.preferences,
            }),
          // The application is created with the fit, in the same transaction.
          { feature: 'jobFit', newApplication: { company, role, jobDescription } },
          ({ id, jobApplicationId, result }) => jsonResult({ id, jobApplicationId, ...result }),
        );
      }),
  );
}

// ─── mock interview (voice only) ──────────────────────────────────────

/**
 * The mock interview is a live voice call in the browser (WebRTC), which an
 * MCP client cannot hold. The tool keeps its name so agents that know it still
 * find it, and answers with a short explanation plus the link that opens the
 * interview already set up. It spends nothing: minutes are billed by the call.
 */
function registerMockInterview(server: McpServer): void {
  server.registerTool(
    'run_mock_interview',
    {
      title: 'Start a voice mock interview',
      description:
        "Free. The mock interview is a real-time voice call with an AI interviewer in the TOPTECH web app; it cannot run inside this chat. Returns a link that opens it for the user (optionally for one of their tracked job applications). Use when the user wants to rehearse an interview. The call itself uses the plan's voice minutes.",
      inputSchema: {
        jobApplicationId: z.string().min(1).max(64).optional(),
        locale,
      },
      // Not read-only on purpose: the assistant offers it as a button, so
      // the call starts when the person clicks, never on the model's own.
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    (input) =>
      runTool(async () => {
        const query = input.jobApplicationId ? `?jobId=${encodeURIComponent(input.jobApplicationId)}` : '';
        const url = appUrl(input.locale, `/mock-interview${query}`);
        return jsonResult({
          voiceOnly: true,
          url,
          message:
            'The mock interview is a live voice call (about 10-20 minutes) with an AI interviewer who asks real questions for the chosen company and role, follows up, and then gives written feedback. Open the link in a browser with a microphone (typing answers is also possible).',
        });
      }),
  );
}

// ─── job tracker (no quota) ───────────────────────────────────────────

const contactSchema = z
  .object({
    name: z.string().max(LIMITS.contactName).optional(),
    role: z.string().max(LIMITS.contactRole).optional().describe('Their role, e.g. "Tech Recruiter".'),
    linkedinUrl: z.string().max(LIMITS.contactLinkedinUrl).optional(),
  })
  .describe(
    'The recruiter or person the user talks to about this application. On update only the parts sent change; an empty string removes a part.',
  );

/** Live-tracker fields, shared by add and update. */
const trackerFieldsSchema = {
  channel: z
    .enum(JOB_APPLICATION_CHANNELS)
    .describe('How it was sent: easy_apply, company_site, referral, headhunter or direct_contact.'),
  referredBy: z.string().max(LIMITS.referredBy).describe('Who referred the user (a person).'),
  contact: contactSchema,
  lastInteractionAt: isoDate.describe('Last time the user and the company were in touch (YYYY-MM-DD or ISO).'),
  nextAction: z.string().max(LIMITS.nextAction).describe('The next thing to do, e.g. "Entregar la prueba técnica".'),
  nextActionDueAt: isoDate.describe('Deadline of nextAction (YYYY-MM-DD or ISO).'),
  closeReason: z.string().max(LIMITS.closeReason).describe('Why the application ended.'),
  closedBy: z.enum(['me', 'company']).describe('Who ended it: me (the user said no) or company.'),
};

const DATE_FIELDS = new Set(['appliedAt', 'followedUpAt', 'lastInteractionAt', 'nextActionDueAt']);

/** Tool input → Convex args: ISO dates become epoch ms; nulls become the `clear` list. */
function trackerArgs(input: Record<string, unknown>): {
  fields: Record<string, unknown>;
  clear: ClearableJobApplicationField[];
} {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    fields[key] = DATE_FIELDS.has(key) ? parseIsoDate(value as string, key) : value;
  }
  const clear = CLEARABLE_JOB_APPLICATION_FIELDS.filter((field) => input[field] === null);
  return { fields, clear };
}

const ISO = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

/** A pending item for agents: ISO dates and a one-line suggestion they can rephrase. */
function describePending(item: FunctionReturnType<typeof api.jobApplications.getMyPending>[number]) {
  const who = item.contactName ? `${item.contactName} at ${item.company}` : `the recruiter at ${item.company}`;
  const suggestion = {
    next_action_overdue: `Overdue: "${item.action ?? 'next action'}" for ${item.company}. Do it or set a new date.`,
    next_action_due: `Due soon: "${item.action ?? 'next action'}" for ${item.company}.`,
    interview_soon: `Interview with ${item.company} coming up. Rehearse with a mock interview for ${item.role}.`,
    thank_you: `Send a thank-you note to ${who} within 24 h of the interview.`,
    follow_up: `${item.days} days without contact. Write a short follow-up to ${who}, or close the application.`,
    offer_pending: `Offer from ${item.company} waiting for your answer. Check your range in Salary Radar before negotiating.`,
  }[item.kind];
  const { at, ...rest } = item;
  const dateKey = item.kind.startsWith('next_action')
    ? 'dueAt'
    : item.kind === 'thank_you'
      ? 'interviewedAt'
      : 'interviewAt';
  return { ...rest, ...(at === undefined ? {} : { [dateKey]: ISO(at) }), suggestion };
}

const contactFieldsSchema = {
  company: z.string().max(120),
  role: z.string().max(160),
  linkedinUrl: z.string().max(2048),
  canRefer: z.boolean().describe('True if this person can refer the user.'),
  notes: z.string().max(2000),
  lastInteractionAt: isoDate.describe('Last time the user and this person talked (YYYY-MM-DD or ISO).'),
};

/** Networking contacts (live tracker 1f): who the user talks to and whether they can refer. Free. */
function registerNetworkingContactTools(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'add_networking_contact',
    {
      title: 'Add a networking contact',
      description:
        'Save a person the user talks to in their search: name, company, role, LinkedIn URL, whether they can refer, notes, last interaction. Link them to an application with update_job_application (referredByContactId). Free. Returns the contact id.',
      inputSchema: {
        name: z.string().min(1).max(120),
        ...Object.fromEntries(Object.entries(contactFieldsSchema).map(([k, schema]) => [k, schema.optional()])),
      },
    },
    (input) =>
      runTool(async () => {
        const { fields } = trackerArgs(input);
        const id = await p
          .userClient()
          .mutation(api.networkingContacts.create, fields as FunctionArgs<typeof api.networkingContacts.create>);
        return jsonResult({ id });
      }),
  );

  server.registerTool(
    'update_networking_contact',
    {
      title: 'Edit a networking contact',
      description:
        'Edit a networking contact. Send only the fields to change; null empties a field. Free. Returns the contact id.',
      inputSchema: {
        id: z.string().min(1).max(64).describe('The contact id (from list_my_networking_contacts).'),
        name: z.string().min(1).max(120).optional(),
        ...Object.fromEntries(
          Object.entries(contactFieldsSchema).map(([k, schema]) => [k, schema.nullable().optional()]),
        ),
      },
      annotations: { idempotentHint: true },
    },
    (input) =>
      runTool(async () => {
        const { id, ...rest } = input as Record<string, unknown> & { id: string };
        const { fields } = trackerArgs(rest);
        const clear = Object.keys(contactFieldsSchema).filter((field) => rest[field] === null);
        if (Object.keys(fields).length === 0 && clear.length === 0) {
          throw new Error('Nothing to update: send at least one field.');
        }
        await p.userClient().mutation(api.networkingContacts.update, {
          id,
          ...fields,
          ...(clear.length > 0 ? { clear } : {}),
        } as FunctionArgs<typeof api.networkingContacts.update>);
        return jsonResult({ id });
      }),
  );

  registerQueryTool(
    server,
    'list_my_networking_contacts',
    {
      title: 'List my networking contacts',
      description:
        'Your networking contacts, newest first, with referredApplications (how many applications each one referred). Free (read-only).',
    },
    api.networkingContacts.list,
    { getClient: p.userClient },
  );
}

function registerJobTrackerTools(server: McpServer, p: McpPrincipalContext): void {
  server.registerTool(
    'add_job_application',
    {
      title: 'Add a job to my tracker',
      description:
        'Add a job application to your tracker. Free (does not consume any feature quota). Returns the created application id.',
      inputSchema: {
        company: z.string().min(1).max(200),
        role: z.string().min(1).max(200),
        jobDescription: z.string().max(10000).optional(),
        url: z.string().url().max(2000).optional(),
        location: z.string().max(200).optional(),
        workMode: z.enum(WORK_MODES).optional(),
        salaryMin: z.number().nonnegative().optional(),
        salaryMax: z.number().nonnegative().optional(),
        status: z.enum(JOB_STATUSES).default('saved'),
        notes: z.string().max(5000).optional(),
        referral: z.boolean().optional().describe('True if you applied (or will apply) through a referral.'),
        appliedAt: isoDate.optional().describe('Date it was sent (YYYY-MM-DD or ISO); defaults to now once applied.'),
        ...Object.fromEntries(Object.entries(trackerFieldsSchema).map(([k, schema]) => [k, schema.optional()])),
      },
    },
    (input) =>
      runTool(async () => {
        const { fields } = trackerArgs(input);
        const id = await p
          .userClient()
          .mutation(api.jobApplications.create, fields as FunctionArgs<typeof api.jobApplications.create>);
        return jsonResult({ id, status: input.status });
      }),
  );

  server.registerTool(
    'update_job_application_status',
    {
      title: 'Update a tracked job status',
      description:
        'Move a tracked job application to a new status (e.g. applied → interview → offer) and optionally mark whether it went through a referral. Free. To edit any other field use update_job_application.',
      inputSchema: {
        id: z.string().min(1).describe('The job application id (from add_job_application / list_my_job_applications).'),
        status: z.enum(JOB_STATUSES),
        referral: z.boolean().optional().describe('Set true/false to record whether this application used a referral.'),
      },
    },
    (input) =>
      runTool(async () => {
        const id = input.id as Id<'jobApplications'>;
        if (input.referral === undefined) {
          await p.userClient().mutation(api.jobApplications.updateStatus, { id, status: input.status });
        } else {
          await p.userClient().mutation(api.jobApplications.update, {
            id,
            status: input.status,
            referral: input.referral,
          });
        }
        return jsonResult({ id: input.id, status: input.status, referral: input.referral });
      }),
  );

  server.registerTool(
    'update_job_application',
    {
      title: 'Edit a tracked job application',
      description:
        'Edit any field of an existing tracked job application: notes, contact, next action and its due date, last interaction, follow-up date, channel, referrer, dates, salary, status, close reason and who closed it. Send only the fields to change; send null to empty a field (interviewDates: null removes every interview). interviewDates replaces the whole list. Free. Returns the updated application.',
      inputSchema: {
        id: z.string().min(1).max(64).describe('The job application id (from list_my_job_applications).'),
        company: z.string().min(1).max(LIMITS.company).optional(),
        role: z.string().min(1).max(LIMITS.role).optional(),
        status: z.enum(JOB_STATUSES).optional(),
        jobDescription: z.string().max(LIMITS.jobDescription).nullable().optional(),
        url: z.string().max(LIMITS.url).nullable().optional(),
        location: z.string().max(LIMITS.location).nullable().optional(),
        workMode: z.enum(WORK_MODES).nullable().optional(),
        salaryMin: z.number().nonnegative().nullable().optional(),
        salaryMax: z.number().nonnegative().nullable().optional(),
        notes: z
          .string()
          .max(LIMITS.notes)
          .nullable()
          .optional()
          .describe('Replaces the notes (read them first to append).'),
        referral: z.boolean().nullable().optional(),
        appliedAt: isoDate.nullable().optional().describe('Date it was sent (YYYY-MM-DD or ISO).'),
        followedUpAt: isoDate.nullable().optional().describe('Date the user last followed up with the company.'),
        offerOutcome: z.enum(['pending', 'accepted', 'declined']).nullable().optional(),
        referredByContactId: z
          .string()
          .min(1)
          .max(64)
          .nullable()
          .optional()
          .describe('Link a networking contact (from list_my_networking_contacts) as the referrer; null unlinks.'),
        interviewDates: z
          .array(isoDate)
          .max(10)
          .nullable()
          .optional()
          .describe('Every interview date (ISO), replacing the list.'),
        ...Object.fromEntries(
          Object.entries(trackerFieldsSchema).map(([k, schema]) => [k, schema.nullable().optional()]),
        ),
      },
      annotations: { idempotentHint: true },
    },
    (input) =>
      runTool(async () => {
        const { id: rawId, interviewDates, ...rest } = input as Record<string, unknown> & { id: string };
        const id = rawId as Id<'jobApplications'>;
        const { fields, clear } = trackerArgs(rest);
        if (interviewDates !== undefined) {
          fields.interviewDates = ((interviewDates as string[] | null) ?? []).map((d) =>
            parseIsoDate(d, 'interviewDates'),
          );
        }
        if (Object.keys(fields).length === 0 && clear.length === 0) {
          throw new Error('Nothing to update: send at least one field.');
        }
        await p.userClient().mutation(api.jobApplications.update, {
          id,
          ...fields,
          ...(clear.length > 0 ? { clear } : {}),
        } as FunctionArgs<typeof api.jobApplications.update>);
        const job = await p.userClient().query(api.jobApplications.getById, { id });
        if (!job) throw new Error('Job application not found.');
        return jsonResult(job);
      }),
  );

  server.registerTool(
    'get_application_workspace',
    {
      title: 'Next steps for one application ("Modo candidatura")',
      description:
        'The ordered prep plan for one tracked job application: CV Roast, Mi CV fixes, a Mi CV copy tailored to the job, Cover Letter, Salary check, Mock Interview for that company and role, then apply and follow up. Each step says done/next/todo and the in-app page that runs it with the job prefilled (href) or opens its saved result (resultHref); `nextStep` is the one to do now. Free (read-only).',
      inputSchema: {
        id: z.string().min(1).max(64).describe('The job application id (from list_my_job_applications).'),
      },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runTool(async () => {
        const workspace = await p.userClient().query(api.applicationWorkspace.get, { id: input.id });
        if (!workspace) throw new Error('Job application not found.');
        return jsonResult(workspace);
      }),
  );

  server.registerTool(
    'get_my_pending_today',
    {
      title: 'What is pending today in my job search',
      description:
        'What the tracker asks you to do now, most urgent first: next actions overdue or due within 2 days, interviews in the next 48 h, thank-you notes after an interview, follow-ups after 7 days without contact, and offers with no decision yet. Each item has the application id, company, role, dates (ISO) and a suggestion. Free (read-only).',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () => {
        const items = await p.userClient().query(api.jobApplications.getMyPending, {});
        return jsonResult({ count: items.length, items: items.map(describePending) });
      }),
  );

  registerNetworkingContactTools(server, p);

  // list_my_job_applications is registered in registerReadTools (reuses registerQueryTool).
}

// ─── read tools ───────────────────────────────────────────────────────

function registerReadTools(server: McpServer, p: McpPrincipalContext): void {
  // Reuse registerQueryTool (tool-helpers) with the per-request user client, so
  // these read-only proxies don't re-implement its runTool/jsonResult/readOnlyHint
  // boilerplate. Each proxies a no-arg public query as the token's user.
  const readers: Array<{
    name: string;
    title: string;
    ref: FunctionReference<'query', 'public', Record<string, never>>;
  }> = [
    { name: 'list_my_cv_roasts', title: 'List my recent CV roasts', ref: api.cvRoasts.getMyRecent },
    { name: 'list_my_salary_analyses', title: 'List my recent salary analyses', ref: api.salaryAnalyses.getMyRecent },
    {
      name: 'list_my_linkedin_reviews',
      title: 'List my recent LinkedIn reviews',
      ref: api.linkedinReviews.getMyRecent,
    },
    { name: 'list_my_cover_letters', title: 'List my recent cover letters', ref: api.coverLetters.getMyRecent },
    { name: 'list_my_mock_interviews', title: 'List my recent mock interviews', ref: api.mockInterviews.getMyRecent },
    { name: 'list_my_job_applications', title: 'List my recent tracked jobs', ref: api.jobApplications.getMyRecent },
  ];
  for (const r of readers) {
    registerQueryTool(server, r.name, { title: r.title, description: `${r.title} (read-only).` }, r.ref, {
      getClient: p.userClient,
    });
  }

  registerQueryTool(
    server,
    'get_my_entitlements',
    {
      title: 'My plan & remaining usage',
      description:
        'Show your current plan, model tier, and remaining uses per feature (mockInterview is remaining voice-interview minutes).',
    },
    api.billing.getMyEntitlements,
    { getClient: p.userClient },
  );
}
