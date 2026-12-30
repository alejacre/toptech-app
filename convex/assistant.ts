import { query } from './_generated/server';
import { getAuthUserId } from './auth';
import { loadMyActivity } from './dashboard';
import { loadPrepStepsByJob } from './lib/preparation';
import { displayStatus } from './lib/jobApplicationStatus';
import { hasJobDescription } from './lib/jobApplicationDetails';

const JOB_LIMIT = 50;

/**
 * Everything the TOPTECH assistant needs to say "where you are / what's next"
 * for the signed-in user, in one round trip: the dashboard activity (same shape
 * `getNextRecommendedTool` reads), whether a profile exists, and each recent job
 * application with its prep checklist. Only the caller's own rows are read.
 */
export const getMyState = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const [activity, profile, jobs] = await Promise.all([
      loadMyActivity(ctx, userId),
      ctx.db
        .query('userProfiles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
      ctx.db
        .query('jobApplications')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .order('desc')
        .take(JOB_LIMIT),
    ]);
    const prepByJob = await loadPrepStepsByJob(ctx, userId, jobs);

    return {
      hasProfile: profile !== null,
      activity,
      jobs: jobs.map((job) => ({
        id: job._id,
        company: job.company,
        role: job.role,
        status: displayStatus(job.status),
        referral: job.referral ?? false,
        hasJobDescription: hasJobDescription(job),
        appliedAt: job.appliedAt,
        interviewAt: job.interviewAt,
        updatedAt: job.updatedAt,
        prep: prepByJob.get(job._id)!,
      })),
    };
  },
});
