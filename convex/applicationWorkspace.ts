import { mutation, query } from './_generated/server';
import type { QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { buildWorkspace, type WorkspaceInput } from './lib/applicationWorkspace';
import { getOwned, requireOwned } from './lib/ownership';
import { displayStatus } from './lib/jobApplicationStatus';
import type { PrepTable } from './lib/tables';
import { writeJobApplication } from './lib/jobApplicationWrite';
import { hasJobDescription } from './lib/jobApplicationDetails';

/** The caller's latest row of a prep table linked to the application. */
async function latestFor<T extends PrepTable>(
  ctx: QueryCtx,
  table: T,
  userId: Id<'users'>,
  jobId: Id<'jobApplications'>,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- index builder type differs per table
  const byJob = (q: any) => q.eq('jobApplicationId', jobId);
  const rows = await ctx.db.query(table).withIndex('by_jobApp', byJob).collect();
  return rows.filter((row) => row.userId === userId).sort((a, b) => b._creationTime - a._creationTime)[0] ?? null;
}

/** The workspace of one of the caller's applications; null when it is not theirs. */
export async function loadWorkspace(ctx: QueryCtx, userId: Id<'users'>, id: Id<'jobApplications'>, now = Date.now()) {
  const job = await getOwned(ctx, 'jobApplications', id, userId);
  if (!job) return null;
  const [roast, letter, salary, mock, tailored, docs] = await Promise.all([
    latestFor(ctx, 'cvRoasts', userId, id),
    latestFor(ctx, 'coverLetters', userId, id),
    latestFor(ctx, 'salaryAnalyses', userId, id),
    latestFor(ctx, 'mockInterviews', userId, id),
    latestFor(ctx, 'resumeDocuments', userId, id),
    ctx.db
      .query('resumeDocuments')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect(),
  ]);
  const base = docs
    .filter((doc) => !doc.jobApplicationId && !doc.parentDocumentId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const fromRoast = roast ? docs.find((doc) => doc.sourceRoastId === roast._id && !doc.jobApplicationId) : undefined;
  // The follow-up step reads the whole contact trail, like the pending list (`followUpState`).
  const input = {
    jobId: job._id,
    status: displayStatus(job.status),
    appliedAt: job.appliedAt,
    followedUpAt: job.followedUpAt,
    lastInteractionAt: job.lastInteractionAt,
    statusHistory: job.statusHistory,
    interviewAt: job.interviewAt,
    interviewDates: job.interviewDates,
    nextActionDueAt: job.nextActionDueAt,
    now,
    roastId: roast?._id,
    roastAt: roast?.createdAt,
    coverLetterId: letter?._id,
    salaryId: salary?._id,
    mockInterviewId: mock?._id,
    tailoredDocId: tailored?._id,
    baseDocId: base?._id,
    baseDocUpdatedAt: base?.updatedAt,
    roastDocId: fromRoast?._id,
  } satisfies WorkspaceInput;
  const workspace = buildWorkspace(input);
  return {
    job: {
      id: job._id,
      company: job.company,
      role: job.role,
      status: displayStatus(job.status),
      hasJobDescription: hasJobDescription(job),
      appliedAt: job.appliedAt ?? null,
      interviewAt: job.interviewAt ?? null,
    },
    roastScore: roast?.analysis.overallScore ?? null,
    ...workspace,
  };
}

/** "Modo candidatura" for one application. Only the owner gets it. */
export const get = query({
  // A plain string: the id comes from the URL, and a malformed one is "not found", not an error.
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    const jobId = ctx.db.normalizeId('jobApplications', id);
    if (!userId || !jobId) return null;
    return loadWorkspace(ctx, userId, jobId);
  },
});

/** "Ya escribí": the follow-up for this application is done. */
export const markFollowedUp = mutation({
  args: { id: v.id('jobApplications') },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const job = await requireOwned(ctx, 'jobApplications', id, userId);
    await writeJobApplication(ctx, job, { fields: { followedUpAt: Date.now() } }, 'workspace');
    return null;
  },
});
