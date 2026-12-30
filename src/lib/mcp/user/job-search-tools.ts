import { z } from 'zod';
import { LOCALES } from '@/i18n/locales';
import type { McpServer } from '@modelcontextprotocol/server';
import { errorResult, jsonResult, runDestructive, runTool } from '../tool-helpers';
import type { McpPrincipalContext } from '../principal';
import { isoDate, parseIsoDate } from './iso-date';
import { callInternalMutation } from '@/lib/oauth/server';
import type { JobFinalizer, McpJob } from './job-finalizers';
import {
  SUB_STEP_ROUTES,
  createExtractJob,
  createOnboardingFollowUpJob,
  createOnboardingProfileJob,
} from '@/lib/api/sub-step-ai-jobs';
import { onboardingFollowUpSchema, onboardingProfileSchema } from '@/lib/validations/onboarding';
import { getOnboardingOpeningQuestion } from '@/lib/ai/prompts/onboarding-prompts';
import { buildOnboardingProfileUpsert, parseFollowUpQuestions } from '@/lib/onboarding/profile-upsert';
import { extractJobInputSchema, loadJobPostingContent } from '@/lib/server/job-posting-content';
import { applicationFieldsFromPosting, parseExtractedJob } from '@/lib/job-search/extracted-job';
import { ACCOUNT_LIMITS } from '../../../../convex/lib/accountLimits';
import { offeredWorkMode } from '../../../../convex/lib/jobApplicationValidation';
import { EDITABLE_PROFILE_FIELDS, type ProfileValueKind } from '../../../../convex/lib/profileFields';
import { GOAL_TYPES, MANUAL_GOALS, MAX_GOALS, MAX_TARGET } from '../../../../convex/lib/weeklyPlan';
import { api, internal } from '../../../../convex/_generated/api';
import type { FunctionArgs } from 'convex/server';
import type { Id } from '../../../../convex/_generated/dataModel';

/**
 * Job search over the user MCP, through the web app's own Convex functions and
 * the AI job code its routes share (src/lib/api/sub-step-ai-jobs.ts):
 *
 * - Profile and onboarding: read the account and the onboarding profile, edit
 *   them (users.updateProfile, onboarding.updateProfileField), and run the
 *   onboarding itself: the interview follow-ups and the profile are the same
 *   no-quota aiJobs as /api/onboarding/*, under the same hourly budget per
 *   route. The profile is saved by get_job_search_ai_result with the wizard's
 *   own rule (buildOnboardingProfileUpsert).
 * - The "Tu búsqueda" home: next action, weekly plan, reminder emails.
 * - Extracting a job posting from a URL or text, as /api/extract-job.
 * - Tracker actions the web has: delete, interview dates, followed up.
 *
 * Not exposed, on purpose: the profile photo (an image upload through a Convex
 * storage URL, which an MCP client cannot send), the wizard's resumable draft
 * (onboarding.saveDraft/getDraft, browser UI state; the profile tool clears it
 * once a profile is saved), "skip onboarding" (a UI dismissal: an assistant
 * simply does not start it) and updateAspirations (update_my_profile_field
 * edits the same aspiration fields).
 */

export type JobSearchToolDeps = McpPrincipalContext;

const applicationId = z.string().min(1).max(64).describe('The job application id (from list_my_job_applications).');

export function registerJobSearchTools(server: McpServer, deps: JobSearchToolDeps): void {
  registerProfile(server, deps);
  registerOnboarding(server, deps);
  registerHome(server, deps);
  registerExtractJob(server, deps);
  registerTrackerActions(server, deps);
}

const locale = z.enum(LOCALES).default('es');

/** The web route's hourly budget (deps.overRouteBudget): these jobs spend no plan quota, so it is their ceiling on both surfaces. */
const OVER_BUDGET = 'Too many requests for this step in the last hour. Try again later.';

const pendingJob = (jobId: string) => ({
  jobId,
  status: 'pending',
  nextTool: 'get_job_search_ai_result',
  pollAfterSeconds: 5,
});

/** Stored on the job so get_job_search_ai_result can finish it the way the web does. */
const aspirationsSchema = z.object({
  trackPreference: z.enum(['ic', 'manager', 'mixed', 'unsure']).optional(),
  targetRole: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('The role they want next, or "same" to keep the current one.'),
  targetSeniority: z.enum(['senior', 'staff', 'manager', 'director_plus']).optional(),
});

const subStepContextSchema = z.discriminatedUnion('feature', [
  z.object({ version: z.literal(1), feature: z.literal('onboardingFollowUp') }),
  z.object({
    version: z.literal(1),
    feature: z.literal('onboardingProfile'),
    mode: z.enum(['quick', 'interview']),
    responses: z.array(z.object({ question: z.string(), response: z.string(), responseMethod: z.string() })),
    aspirations: aspirationsSchema.optional(),
  }),
  z.object({ version: z.literal(1), feature: z.literal('extractJob'), url: z.string().optional() }),
]);
type SubStepContext = z.infer<typeof subStepContextSchema>;

// ─── profile ──────────────────────────────────────────────────────────

type ProfileField = keyof typeof EDITABLE_PROFILE_FIELDS;
const PROFILE_FIELD_NAMES = Object.keys(EDITABLE_PROFILE_FIELDS) as [ProfileField, ...ProfileField[]];

const PROFILE_VALUE = {
  string: z.string().trim().min(1).max(2000),
  number: z.number().int().min(0).max(60),
  strings: z.array(z.string().trim().min(1).max(100)).max(30),
} as const satisfies Record<ProfileValueKind, z.ZodType>;

function registerProfile(server: McpServer, deps: JobSearchToolDeps): void {
  const { userClient } = deps;
  server.registerTool(
    'get_my_profile',
    {
      title: 'My profile and onboarding answers',
      description:
        "The user's account (name, email, phone, current salary) and their career profile from onboarding: summary, structuredProfile (sector, seniority, years of experience, objective, skills, target role, aspirations) and the answers it was built from. The tools use this profile as context. Without a profile yet (onboarding.hasProfile false), run the onboarding: ask onboarding.openingQuestion, then start_onboarding_interview, or the quick mode with generate_onboarding_profile. Free (read-only).",
      inputSchema: { locale },
      annotations: { readOnlyHint: true },
    },
    ({ locale: inputLocale }) =>
      runTool(async () => {
        const client = userClient();
        const [user, status, profile] = await Promise.all([
          client.query(api.users.currentUser, {}),
          client.query(api.onboarding.getOnboardingStatus, {}),
          client.query(api.onboarding.getMyProfile, {}),
        ]);
        if (!user) return errorResult('No signed-in user for this token.');
        return jsonResult({
          account: {
            name: user.name,
            email: user.email,
            ...(user.phone !== undefined && { phone: user.phone }),
            ...(user.currentSalary !== undefined && { currentSalary: user.currentSalary }),
          },
          onboarding: {
            hasProfile: status?.hasProfile ?? false,
            skippedOnboarding: status?.skippedOnboarding ?? false,
            ...(!profile && { openingQuestion: getOnboardingOpeningQuestion(inputLocale) }),
          },
          profile: profile
            ? {
                summary: profile.summary,
                structuredProfile: profile.structuredProfile ?? {},
                answers: profile.rawResponses,
                updatedAt: profile.updatedAt,
              }
            : null,
        });
      }),
  );

  server.registerTool(
    'update_my_account',
    {
      title: 'Edit my account details',
      description:
        "Change the user's name, phone or current gross annual salary (the Salary Radar uses it to compare), as on the profile page. Send only what changes. The email and the photo are not editable here. Free.",
      inputSchema: {
        name: z.string().trim().min(1).max(ACCOUNT_LIMITS.name).optional(),
        phone: z.string().trim().max(ACCOUNT_LIMITS.phone).optional(),
        currentSalary: z
          .number()
          .nonnegative()
          .max(ACCOUNT_LIMITS.currentSalary)
          .optional()
          .describe('Gross annual salary.'),
      },
      annotations: { idempotentHint: true },
    },
    (input) =>
      runTool(async () => {
        const patch = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
        if (Object.keys(patch).length === 0) return errorResult('Nothing to update: send at least one field.');
        await userClient().mutation(api.users.updateProfile, patch);
        return jsonResult({ updated: Object.keys(patch) });
      }),
  );

  server.registerTool(
    'update_my_profile_field',
    {
      title: 'Edit one field of my career profile',
      description:
        'Correct one field of the onboarding profile, as the edit buttons on the profile page do. value is text for most fields, a whole number for structuredProfile.yearsOfExperience, and a list of strings for painPoints and keySkills (send the full list). Only skills the user actually has: the tools treat keySkills as confirmed facts. Needs a profile (get_my_profile). Free.',
      inputSchema: {
        field: z.enum(PROFILE_FIELD_NAMES),
        value: z.union([PROFILE_VALUE.string, PROFILE_VALUE.number, PROFILE_VALUE.strings]),
      },
      annotations: { idempotentHint: true },
    },
    ({ field, value }) =>
      runTool(async () => {
        const kind = EDITABLE_PROFILE_FIELDS[field];
        const checked = PROFILE_VALUE[kind].safeParse(value);
        if (!checked.success) return errorResult(`${field} takes a ${kind} value.`);
        await userClient().mutation(api.onboarding.updateProfileField, { field, value: checked.data });
        return jsonResult({ field, value: checked.data });
      }),
  );
}

// ─── onboarding AI jobs (no plan quota, the web routes' hourly budget) ──

function registerOnboarding(server: McpServer, deps: JobSearchToolDeps): void {
  const { userClient } = deps;
  server.registerTool(
    'start_onboarding_interview',
    {
      title: 'Onboarding interview: get the follow-up questions',
      description:
        "Interview mode of the onboarding, step 1. Pass the user's own answer to the opening question (get_my_profile onboarding.openingQuestion, at least 30 characters); returns a jobId. Poll get_job_search_ai_result for 2-4 follow-up questions, ask them one by one, then call generate_onboarding_profile with every question and answer. Free: it spends no plan quota, but is limited to a few runs per hour, like the app.",
      inputSchema: { initialResponse: onboardingFollowUpSchema.shape.initialResponse, locale },
    },
    (input) =>
      runTool(async () => {
        if (await deps.overRouteBudget(SUB_STEP_ROUTES.onboardingFollowUp)) return errorResult(OVER_BUDGET);
        const context: SubStepContext = { version: 1, feature: 'onboardingFollowUp' };
        const jobId = await createOnboardingFollowUpJob(userClient(), input, JSON.stringify(context));
        return jsonResult(pendingJob(jobId));
      }),
  );

  server.registerTool(
    'generate_onboarding_profile',
    {
      title: 'Onboarding: build my career profile',
      description:
        "Last step of the onboarding: builds the career profile the other tools use as context from the user's answers. Interview mode: the opening question and the follow-ups (start_onboarding_interview) with the user's answers, in order. Quick mode: one answer each for sector, experience, level, role and goal (question = that id). Add the aspirations when the user gave them (track ic/manager/mixed/unsure, target role, target seniority). Only the user's own words; never invent answers. Returns a jobId; poll get_job_search_ai_result, which saves the profile (replacing an earlier one). Free: it spends no plan quota, but is limited to a few runs per hour, like the app.",
      inputSchema: {
        mode: z.enum(['quick', 'interview']),
        responses: z
          .array(
            z.object({
              question: z.string().min(1).max(500),
              response: z.string().min(1).max(5000),
              responseMethod: z.enum(['voice', 'text']).default('text'),
            }),
          )
          .min(2)
          .max(10),
        aspirations: aspirationsSchema.optional(),
        locale,
      },
    },
    ({ mode, responses, aspirations, locale: inputLocale }) =>
      runTool(async () => {
        const input = onboardingProfileSchema.parse({
          responses: responses.map((answer) => ({ ...answer, responseMethod: answer.responseMethod ?? 'text' })),
          mode,
          locale: inputLocale,
        });
        if (await deps.overRouteBudget(SUB_STEP_ROUTES.onboardingProfile)) return errorResult(OVER_BUDGET);
        const context: SubStepContext = {
          version: 1,
          feature: 'onboardingProfile',
          mode,
          responses: input.responses,
          ...(aspirations && Object.keys(aspirations).length > 0 && { aspirations }),
        };
        const jobId = await createOnboardingProfileJob(userClient(), input, JSON.stringify(context));
        return jsonResult(pendingJob(jobId));
      }),
  );
}

// ─── result of the sub-step jobs ───────────────────────────────────────

export const JOB_SEARCH_POLL_TOOL = {
  title: 'Get an onboarding or job extraction result',
  description:
    'Check a job returned by start_onboarding_interview, generate_onboarding_profile or extract_job_posting; poll until completed (about 5-20 seconds). Follow-ups return the questions to ask. The profile job saves the profile on its first completed read and returns it. A job extraction returns the posting fields plus suggestedApplication, ready for add_job_application once the user confirms. Other jobs: get_ai_job_result. Free.',
  jobId: z.string().min(1).max(64),
};

type ContextOf<F extends SubStepContext['feature']> = Extract<SubStepContext, { feature: F }>;
const subStepSchema = <F extends SubStepContext['feature']>(feature: F) =>
  subStepContextSchema.options.find((option) => option.shape.feature.value === feature) as unknown as z.ZodType<
    ContextOf<F>
  >;

const failed = (job: McpJob) => errorResult(`AI job failed: ${job.error ?? 'Unknown error'}`);
const resultOf = (job: McpJob) => job.result as Record<string, unknown> | undefined;
const NO_RESULT = 'AI job completed without a usable result.';

/** Free jobs: no quota to settle, so a failure is only reported and nothing is closed. */
export const jobSearchFinalizers: JobFinalizer[] = [
  {
    jobType: 'onboardingFollowUp',
    poll: 'get_job_search_ai_result',
    startedBy: ['start_onboarding_interview'],
    contextSchema: subStepSchema('onboardingFollowUp'),
    async finish(job, _context, { jobId }) {
      if (job.status === 'failed') return failed(job);
      const result = resultOf(job);
      if (!result) return errorResult(NO_RESULT);
      const questions = parseFollowUpQuestions(result);
      if (questions.length === 0) return errorResult('No follow-up questions came back. Try again.');
      return jsonResult({ jobId, status: 'completed', questions, nextTool: 'generate_onboarding_profile' });
    },
  },
  {
    jobType: 'extractJob',
    poll: 'get_job_search_ai_result',
    startedBy: ['extract_job_posting'],
    contextSchema: subStepSchema('extractJob'),
    async finish(job, context, { jobId }) {
      if (job.status === 'failed') return failed(job);
      const result = resultOf(job);
      if (!result) return errorResult(NO_RESULT);
      return jsonResult({
        jobId,
        status: 'completed',
        posting: result,
        suggestedApplication: suggestedApplication(result, (context as ContextOf<'extractJob'>).url),
        nextTool: 'add_job_application',
      });
    },
  },
  {
    jobType: 'onboardingProfile',
    poll: 'get_job_search_ai_result',
    startedBy: ['generate_onboarding_profile'],
    contextSchema: subStepSchema('onboardingProfile'),
    async finish(job, rawContext, { jobId, typedJobId, userId }) {
      if (job.status === 'failed') return failed(job);
      const context = rawContext as ContextOf<'onboardingProfile'>;
      // The profile is saved once: a later read must not overwrite edits made since.
      // Checked before the result, which the payload cleanup may have cleared since.
      const saved = { jobId, status: 'completed', nextTool: 'get_my_profile' };
      if (job.mcpFinalizedAt && job.mcpResultId) return jsonResult({ ...saved, profileId: job.mcpResultId });
      const result = resultOf(job);
      if (!result) return errorResult(NO_RESULT);

      const upsert = buildOnboardingProfileUpsert({
        result,
        rawResponses: context.responses,
        mode: context.mode,
        aspirations: context.aspirations ?? {},
      }) as Omit<FunctionArgs<typeof internal.aiJobs.finalizeMcpOnboardingProfile>, 'jobId' | 'userId'>;
      // One transaction claims the job, saves the profile and clears the wizard draft
      // (else the web would offer to resume the finished onboarding): of two concurrent
      // polls only the first saves; the other gets the profile it saved.
      const handoff = await callInternalMutation(internal.aiJobs.finalizeMcpOnboardingProfile, {
        jobId: typedJobId,
        userId,
        ...upsert,
      });
      if (!handoff) return errorResult('AI job not found.');
      if (!handoff.saved) return jsonResult({ ...saved, profileId: handoff.profileId });
      return jsonResult({
        jobId,
        status: 'completed',
        profileId: handoff.profileId,
        summary: upsert.summary,
        structuredProfile: upsert.structuredProfile,
        nextTool: 'get_my_job_search_home',
      });
    },
  },
];

// ─── "Tu búsqueda" home: next action, weekly plan, reminders (no AI, no quota) ──

const MANUAL_GOAL_TYPES = GOAL_TYPES.filter((type) => MANUAL_GOALS.has(type)) as [
  (typeof GOAL_TYPES)[number],
  ...(typeof GOAL_TYPES)[number][],
];

function registerHome(server: McpServer, deps: JobSearchToolDeps): void {
  const { userClient } = deps;
  server.registerTool(
    'get_my_job_search_home',
    {
      title: 'My job search home ("Tu búsqueda")',
      description:
        'The user\'s job search home, as the app shows it: nextAction (the one step to do now, with its key and in-app href), this week\'s plan (goals with done/target/met, plus doneCapped: true when done is only a lower bound because counting stops at 100; week number, streak), numbers (saved, sent, interviews, offers), the 5 most recent open applications with their prep checklist, follow-ups due, remindersOn and addressSuppressed (true: our emails bounced or were marked as spam, so no reminder reaches the user until they write to admin@toptech.es; after a bounce, confirming the newsletter subscription again also works). Use it to start a session or to answer "what should I do next?". Next: do the next action, then dismiss_next_action; after showing the plan, record_weekly_plan_progress. Free (read-only).',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () => {
        const client = userClient();
        const [home, reminders] = await Promise.all([
          client.query(api.jobSearch.getHome, {}),
          client.query(api.jobSearch.getReminderSettings, {}),
        ]);
        if (!home) return errorResult('No signed-in user for this token.');
        return jsonResult({
          ...home,
          remindersOn: reminders?.remindersOn ?? true,
          // Resend refuses the address: no reminder can reach it, whatever remindersOn says.
          addressSuppressed: reminders?.addressSuppressed ?? false,
        });
      }),
  );

  server.registerTool(
    'dismiss_next_action',
    {
      title: 'Mark the next action as done',
      description:
        'The user did the next action from get_my_job_search_home ("Ya lo hice"): hide it so the next one in priority takes its place. Only the action currently shown can be dismissed; pass its key. Free. Next: get_my_job_search_home for the new next action.',
      inputSchema: { key: z.string().min(1).max(110).describe('nextAction.key from get_my_job_search_home.') },
    },
    ({ key }) =>
      runTool(async () => {
        await userClient().mutation(api.jobSearch.dismissNextAction, { key });
        return jsonResult({ key, dismissed: true });
      }),
  );

  server.registerTool(
    'set_weekly_goals',
    {
      title: 'Set my weekly goals',
      description: `Replace the user's weekly job search goals (at most ${MAX_GOALS}, each a type and a weekly target of 1-${MAX_TARGET}), or reset: true to go back to the defaults for their profile. Types: applications (sent), targetedApplications (sent with a tailored Mi CV or cover letter), interviewPrep (mock interviews), networking (checked off by hand with log_weekly_goal), saveOffers (offers saved to the tracker), cvReview (CV roasts). Ask the user before changing them. Free.`,
      inputSchema: {
        goals: z
          .array(z.object({ type: z.enum(GOAL_TYPES), target: z.number().int().min(1).max(MAX_TARGET) }))
          .min(1)
          .max(MAX_GOALS)
          .optional(),
        reset: z.literal(true).optional().describe('true: drop the custom goals and use the defaults.'),
      },
      annotations: { idempotentHint: true },
    },
    ({ goals, reset }) =>
      runTool(async () => {
        if (!goals === !reset) return errorResult('Send either goals or reset: true.');
        await userClient().mutation(api.jobSearch.setWeeklyGoals, { goals: reset ? null : goals! });
        return jsonResult({ goals: reset ? 'defaults' : goals });
      }),
  );

  server.registerTool(
    'log_weekly_goal',
    {
      title: 'Check off a manual weekly goal',
      description:
        "Add (delta 1) or undo (delta -1) one unit of a goal the app cannot measure on its own, such as a networking contact made this week. The other goals count by themselves from the tracker and the tools. Free. Returns this week's count.",
      inputSchema: {
        type: z.enum(MANUAL_GOAL_TYPES),
        delta: z.union([z.literal(1), z.literal(-1)]).default(1),
      },
    },
    ({ type, delta }) =>
      runTool(async () => {
        const count = await userClient().mutation(api.jobSearch.logManualGoal, { type, delta });
        return jsonResult({ type, count });
      }),
  );

  server.registerTool(
    'record_weekly_plan_progress',
    {
      title: 'Record my weekly plan progress',
      description:
        'Call once after showing the user their weekly plan (get_my_job_search_home), as the home page does: it records the goals met this week and a kept streak, awards the 4-week streak badge, and marks the user active for the reminder emails. Returns newlyCompleted goals and streakKept, to congratulate the user. Safe to repeat. Free.',
      inputSchema: {},
      annotations: { idempotentHint: true },
    },
    () => runTool(async () => jsonResult(await userClient().mutation(api.jobSearch.ackPlanProgress, {}))),
  );

  server.registerTool(
    'set_job_search_reminders',
    {
      title: 'Turn job search reminder emails on or off',
      description:
        'Turn the job search reminder emails (weekly plan, follow-ups, interviews, deadlines, thank-you notes) on or off for the user. addressSuppressed true in the result: our emails bounced or were marked as spam, so none reaches the user until they write to admin@toptech.es (after a bounce, confirming the newsletter subscription again also works). Free.',
      inputSchema: { on: z.boolean() },
      annotations: { idempotentHint: true },
    },
    ({ on }) =>
      runTool(async () => {
        // A suppressed address gets nothing whatever the switch says: the result says so. A backend
        // deployed before that result existed answers null: the switch changed, suppression unknown.
        const result = await userClient().mutation(api.jobSearch.setRemindersOn, { on });
        return jsonResult(result ?? { remindersOn: on, addressSuppressed: null });
      }),
  );
}

// ─── job posting extraction (no plan quota, /api/extract-job's budget) ──

/** The fields the app's "import a posting" form prefills, for add_job_application. */
function suggestedApplication(posting: unknown, url: string | undefined) {
  const { workMode, ...fields } = applicationFieldsFromPosting(parseExtractedJob(posting));
  const mode = offeredWorkMode(workMode);
  return { ...fields, ...(mode && { workMode: mode }), ...(url !== undefined && { url }) };
}

function registerExtractJob(server: McpServer, deps: JobSearchToolDeps): void {
  const { userClient } = deps;
  server.registerTool(
    'extract_job_posting',
    {
      title: 'Read a job posting from a link or text',
      description:
        'Read a job posting the user found (its public URL, or the pasted text when the page needs a login) into company, role, location, work mode, salary, summary, responsibilities and requirements, as "Import a posting" in the tracker does. Returns a jobId; poll get_job_search_ai_result, which returns the fields and a suggestedApplication: confirm it with the user, then add_job_application. Nothing is saved before that. Free: it spends no plan quota, but is limited to a few runs per hour, like the app.',
      inputSchema: {
        url: z.string().trim().url().max(2000).optional().describe('Public https link to the posting.'),
        text: z.string().max(48_000).optional().describe('The posting text, when there is no public link.'),
      },
    },
    (input) =>
      runTool(async () => {
        const parsed = extractJobInputSchema.safeParse(input);
        if (!parsed.success) return errorResult('Send the posting url or its text.');
        if (await deps.overRouteBudget(SUB_STEP_ROUTES.extractJob)) return errorResult(OVER_BUDGET);
        const loaded = await loadJobPostingContent(parsed.data);
        if ('error' in loaded) {
          return errorResult(
            loaded.error === 'unsafe_url'
              ? 'That link is not allowed (only public web addresses).'
              : 'Could not read that page. Ask the user to paste the posting text and send it as text.',
          );
        }
        const context: SubStepContext = {
          version: 1,
          feature: 'extractJob',
          ...(parsed.data.url && { url: parsed.data.url }),
        };
        const jobId = await createExtractJob(userClient(), loaded.content, JSON.stringify(context));
        return jsonResult(pendingJob(jobId));
      }),
  );
}

// ─── tracker actions the web has (no AI, no quota) ───────────────────

function registerTrackerActions(server: McpServer, deps: JobSearchToolDeps): void {
  const { userClient } = deps;
  server.registerTool(
    'delete_job_application',
    {
      title: 'Delete a tracked job application',
      description:
        'Permanently delete one application from the tracker, like the trash button in the app. Only when the user asked to delete that application; to end it but keep the history, use update_job_application_status with rejected or closed instead. Analyses linked to it are kept. Free. Audited.',
      inputSchema: { id: applicationId },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('delete_job_application', { id }, async () => {
        await userClient().mutation(api.jobApplications.remove, { id: id as Id<'jobApplications'> });
        return jsonResult({ id, deleted: true });
      }),
  );

  server.registerTool(
    'set_interview_dates',
    {
      title: 'Set the interview dates of an application',
      description:
        'Replace every interview date of one application with this list (send the full list; [] removes them all). A first future date moves a sent application to interviewing, as in the app, and the tracker then reminds the user before each one. Free. Next: run_mock_interview for that company and role.',
      inputSchema: {
        id: applicationId,
        dates: z.array(isoDate).max(10).describe('Every interview date (ISO), replacing the list; [] clears them.'),
      },
      annotations: { idempotentHint: true },
    },
    ({ id, dates }) =>
      runTool(async () => {
        const ms = dates.map((date) => parseIsoDate(date, 'dates'));
        await userClient().mutation(api.jobApplications.setInterviewDates, {
          id: id as Id<'jobApplications'>,
          dates: ms,
        });
        return jsonResult({ id, interviewDates: ms.map((value) => new Date(value).toISOString()) });
      }),
  );

  server.registerTool(
    'mark_job_application_followed_up',
    {
      title: 'Mark an application as followed up',
      description:
        'Record that the user followed up with the company today ("Ya hice el seguimiento" in the app), which clears the follow-up reminder for 7 days. Call it only after the user says they sent the follow-up. Free.',
      inputSchema: { id: applicationId },
      annotations: { idempotentHint: true },
    },
    ({ id }) =>
      runTool(async () => {
        await userClient().mutation(api.applicationWorkspace.markFollowedUp, { id: id as Id<'jobApplications'> });
        return jsonResult({ id, followedUp: true });
      }),
  );
}
