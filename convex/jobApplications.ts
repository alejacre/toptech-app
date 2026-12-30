import { internalMutation, mutation, query, type QueryCtx } from './_generated/server';
import { ConvexError, v, type VLiteral } from 'convex/values';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import {
  clearableJobApplicationFieldValidator,
  clearedFieldsPatch,
  JOB_APPLICATION_VALIDATION_ERROR,
  jobApplicationChannelValidator,
  jobApplicationClosedByValidator,
  jobApplicationContactValidator,
  normalizeJobApplicationUpdate,
  YEAR_MS,
} from './lib/jobApplicationValidation';
import {
  APPLICATION_COUNT_LIMIT,
  isOpen,
  jobApplicationStatusValidator,
  offerOutcomeValidator,
} from './lib/jobApplicationStatus';
import { withJobApplicationText, withTextForClearedRows } from './lib/jobApplicationDetails';
import { pendingItems } from './lib/jobApplicationPending';
import { insertJobApplication, removeJobApplication, writeJobApplication } from './lib/jobApplicationWrite';
import { cascadeJobApplicationDeletePage, UNLINK_TABLES, type UnlinkTable } from './lib/jobApplicationLinks';
import { loadPrepStepsByJob, loadPrepStepsForJob, type JobPrepSteps } from './lib/preparation';
import { requireOwned } from './lib/ownership';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';

export { insertJobApplication, interviewSchedule, statusChangePatch } from './lib/jobApplicationWrite';

/** Live-tracker fields, shared by create and update. */
const trackerFieldArgs = {
  channel: v.optional(jobApplicationChannelValidator),
  referredBy: v.optional(v.string()),
  contact: v.optional(jobApplicationContactValidator),
  lastInteractionAt: v.optional(v.number()),
  nextAction: v.optional(v.string()),
  nextActionDueAt: v.optional(v.number()),
  closeReason: v.optional(v.string()),
  closedBy: v.optional(jobApplicationClosedByValidator),
};

/**
 * The caller's applications, newest first, text included. Kept for the
 * clients that read the text from this list (the iOS app,
 *: a row whose legacy text was cleared
 * once the dual write stopped gets it from its details row. iOS only: the web
 * lists `getMyJobSummaries` and reads text through `getById`. Removed in the
 * contract phase (docs/decisions/0016-job-application-details.md).
 */
export const getMyJobs = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(APPLICATION_COUNT_LIMIT);
    return withTextForClearedRows(ctx, jobs);
  },
});

/** Applications still in play (not closed), for the navigation badge: the same newest rows `jobSearch.getHome` counts. */
export const getMyOpenCount = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return 0;
    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(APPLICATION_COUNT_LIMIT);
    return jobs.filter((job) => isOpen(job.status)).length;
  },
});

/** How many recent applications the recent lists return. */
const RECENT_LIMIT = 50;

/**
 * Bounded recent-job list with each application's text, for the MCP
 * `list_my_job_applications` (it returns their notes). UI pickers use
 * `getMyRecentSummaries`, which reads no text.
 */
export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECENT_LIMIT);
    return Promise.all(jobs.map((job) => withJobApplicationText(ctx, job)));
  },
});

/** The user's newest `limit` applications as pickers show them (id, company, role, status, last change): no text. */
async function summariesOf(ctx: QueryCtx, userId: Id<'users'>, limit: number) {
  const jobs = await ctx.db
    .query('jobApplications')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .order('desc')
    .take(limit);
  return jobs.map((job) => ({
    _id: job._id,
    company: job.company,
    role: job.role,
    status: job.status,
    updatedAt: job.updatedAt,
  }));
}

/** The recent applications, text-free, for the link-run prompt. */
export const getMyRecentSummaries = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    return userId ? summariesOf(ctx, userId, RECENT_LIMIT) : [];
  },
});

/**
 * Every application (up to APPLICATION_COUNT_LIMIT), text-free, for the web
 * selectors (cover letter, Mi CV duplicate). They read a picked application's
 * text through `getById`; `getMyJobs` is left to the iOS app.
 */
export const getMyJobSummaries = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    return userId ? summariesOf(ctx, userId, APPLICATION_COUNT_LIMIT) : [];
  },
});

/** What the live tracker asks the caller to do now (lib/jobApplicationPending), most urgent first. */
export const getMyPending = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId_updatedAt', (q) => q.eq('userId', userId))
      .order('desc')
      .take(200);
    return pendingItems(jobs, Date.now());
  },
});

export const getById = query({
  args: { id: v.id('jobApplications') },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const job = await ctx.db.get(id);
    if (!job || job.userId !== userId) return null;
    return withJobApplicationText(ctx, job);
  },
});

export const create = mutation({
  args: {
    company: v.string(),
    role: v.string(),
    jobDescription: v.optional(v.string()),
    url: v.optional(v.string()),
    salaryMin: v.optional(v.number()),
    salaryMax: v.optional(v.number()),
    location: v.optional(v.string()),
    workMode: v.optional(v.string()),
    status: jobApplicationStatusValidator,
    notes: v.optional(v.string()),
    appliedAt: v.optional(v.number()),
    interviewAt: v.optional(v.number()),
    referral: v.optional(v.boolean()),
    ...trackerFieldArgs,
  },
  handler: async (ctx, { status, ...fields }) => {
    const userId = await requireAuthenticatedUser(ctx);
    return insertJobApplication(ctx, userId, status, fields);
  },
});

export const update = mutation({
  args: {
    id: v.id('jobApplications'),
    company: v.optional(v.string()),
    role: v.optional(v.string()),
    jobDescription: v.optional(v.string()),
    url: v.optional(v.string()),
    salaryMin: v.optional(v.number()),
    salaryMax: v.optional(v.number()),
    location: v.optional(v.string()),
    workMode: v.optional(v.string()),
    status: v.optional(jobApplicationStatusValidator),
    notes: v.optional(v.string()),
    appliedAt: v.optional(v.number()),
    /** When the next interview is: past interview dates stay, upcoming ones give way to it. */
    interviewAt: v.optional(v.number()),
    referral: v.optional(v.boolean()),
    offerOutcome: v.optional(offerOutcomeValidator),
    followedUpAt: v.optional(v.number()),
    /** Link the caller's networking contact as the referrer (sets referredBy and referral unless given). */
    referredByContactId: v.optional(v.id('networkingContacts')),
    /** Replaces every interview date, like setInterviewDates, in the same write. */
    interviewDates: v.optional(v.array(v.number())),
    ...trackerFieldArgs,
    /** Optional fields to remove (a field cannot be set and cleared in the same call). */
    clear: v.optional(v.array(clearableJobApplicationFieldValidator)),
  },
  handler: async (ctx, { id, status, offerOutcome, interviewDates, referredByContactId, clear, ...fields }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const job = await requireOwned(ctx, 'jobApplications', id, userId);
    const cleared = clearedFieldsPatch(clear, { ...fields, offerOutcome, referredByContactId });
    if (referredByContactId !== undefined) {
      const contact = await requireOwned(ctx, 'networkingContacts', referredByContactId, userId, 'Contact not found');
      // Linking a referrer sets referredBy and referral; clearing them in the same call contradicts it.
      if (clear?.some((field) => field === 'referral' || field === 'referredBy')) {
        throw new ConvexError({
          code: JOB_APPLICATION_VALIDATION_ERROR,
          field: 'referredByContactId',
          reason: 'INVALID_VALUE',
        });
      }
      fields.referredBy ??= contact.name;
      fields.referral ??= true;
    }
    const afterClear = {
      ...job,
      ...Object.fromEntries(Object.keys(cleared).map((field) => [field, undefined])),
    } as Doc<'jobApplications'>;
    const { interviewAt, ...normalized } = normalizeJobApplicationUpdate(fields, afterClear);
    await writeJobApplication(
      ctx,
      job,
      {
        fields: {
          ...cleared,
          ...normalized,
          ...(offerOutcome === undefined ? {} : { offerOutcome }),
          ...(referredByContactId === undefined ? {} : { referredByContactId }),
        },
        status,
        interviewDates,
        interviewAt,
      },
      'edit',
    );
  },
});

export const updateStatus = mutation({
  args: {
    id: v.id('jobApplications'),
    status: jobApplicationStatusValidator,
    /** Date it was sent, when the user records it (defaults to now on the first move to applied). */
    appliedAt: v.optional(v.number()),
    offerOutcome: v.optional(offerOutcomeValidator),
  },
  handler: async (ctx, { id, status, appliedAt, offerOutcome }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const job = await requireOwned(ctx, 'jobApplications', id, userId);
    if (appliedAt !== undefined && (!Number.isFinite(appliedAt) || appliedAt < 0 || appliedAt > Date.now() + YEAR_MS)) {
      throw new ConvexError('Invalid applied date');
    }
    await writeJobApplication(
      ctx,
      job,
      {
        fields: {
          ...(appliedAt === undefined ? {} : { appliedAt }),
          ...(offerOutcome === undefined ? {} : { offerOutcome }),
        },
        status,
      },
      'status',
    );
  },
});

/** Replace the interview dates of an application (the schedule rule is in `lib/jobApplicationWrite`). */
export const setInterviewDates = mutation({
  args: { id: v.id('jobApplications'), dates: v.array(v.number()) },
  returns: v.null(),
  handler: async (ctx, { id, dates }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const job = await requireOwned(ctx, 'jobApplications', id, userId);
    await writeJobApplication(ctx, job, { interviewDates: dates }, 'interview_date');
    return null;
  },
});

/** Delete an application: tool results linked to it stay, unlinked (`lib/jobApplicationLinks`). */
export const remove = mutation({
  args: { id: v.id('jobApplications') },
  handler: async (ctx, { id }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const job = await requireOwned(ctx, 'jobApplications', id, userId);
    await removeJobApplication(ctx, job);
  },
});

/** Continues the delete cascade over a table too large for the deleting transaction (`lib/jobApplicationLinks`). */
export const unlinkDeletedApplicationPage = internalMutation({
  args: {
    table: v.union(
      ...(UNLINK_TABLES.map((table) => v.literal(table)) as [VLiteral<UnlinkTable>, ...VLiteral<UnlinkTable>[]]),
    ),
    userId: v.id('users'),
    jobApplicationId: v.id('jobApplications'),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { table, userId, jobApplicationId, cursor }) => {
    const next = await cascadeJobApplicationDeletePage(ctx, table, userId, jobApplicationId, cursor ?? null);
    if (next !== null) {
      await ctx.scheduler.runAfter(0, internal.jobApplications.unlinkDeletedApplicationPage, {
        table,
        userId,
        jobApplicationId,
        cursor: next,
      });
    }
    return null;
  },
});

const withCount = (steps: JobPrepSteps) => ({ ...steps, completedCount: Object.values(steps).filter(Boolean).length });

/** Which prep tools the caller has run for this application (`lib/preparation`). */
export const getPreparationStatus = query({
  args: { id: v.id('jobApplications') },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const job = await ctx.db.get(id);
    if (!job || job.userId !== userId) return null;

    return withCount(await loadPrepStepsForJob(ctx, userId, id));
  },
});

/** The caller's applications with their prep checklist, for the dashboard (a list: no text guaranteed, see `getMyJobs`). */
export const getMyJobsWithPrep = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(APPLICATION_COUNT_LIMIT);
    const steps = await loadPrepStepsByJob(ctx, userId, jobs);
    return jobs.map((job) => ({ ...job, prep: withCount(steps.get(job._id)!) }));
  },
});
