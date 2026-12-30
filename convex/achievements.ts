import { internalMutation, query } from './_generated/server';
import { v, type VLiteral } from 'convex/values';
import { getAuthUserId } from './auth';
import { hasRunEveryPrepTool, loadPrepIndex } from './lib/preparation';
import type { Doc } from './_generated/dataModel';
import { hasInterviewed, wasSent } from './lib/jobApplicationStatus';
import { FIRST_USE_BADGES, TOOL_TRIGGERS } from './lib/features';

type ToolTrigger = (typeof TOOL_TRIGGERS)[number];

/** Outcome badges: what the search is for, not tool usage. Pure for tests. */
export function outcomeBadges(
  jobs: Pick<
    Doc<'jobApplications'>,
    '_id' | 'status' | 'statusHistory' | 'appliedAt' | 'interviewDates' | 'interviewAt' | 'offerOutcome'
  >[],
  tailored: (jobId: Doc<'jobApplications'>['_id']) => boolean,
): string[] {
  const sent = jobs.filter(wasSent);
  const badges: string[] = [];
  if (sent.length >= 1) badges.push('first_applied');
  if (jobs.some(hasInterviewed)) badges.push('first_real_interview');
  if (jobs.some((job) => job.status === 'offer' || job.offerOutcome !== undefined)) badges.push('first_offer');
  if (sent.filter((job) => tailored(job._id)).length >= 5) badges.push('five_tailored');
  return badges;
}

/**
 * Get all badges unlocked by the current user.
 */
export const getUserBadges = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    return ctx.db
      .query('userAchievements')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .collect();
  },
});

/**
 * Check conditions and award badges after a tool save or candidatura creation.
 * Called internally from other mutations. Idempotent via by_user_badge index.
 */
export const checkAndAward = internalMutation({
  args: {
    userId: v.id('users'),
    trigger: v.union(
      ...(TOOL_TRIGGERS.map((trigger) => v.literal(trigger)) as [VLiteral<ToolTrigger>, ...VLiteral<ToolTrigger>[]]),
      v.literal('jobApplication'),
      v.literal('streak'),
    ),
    /** Weeks in a row with the weekly plan met, for the streak badge. */
    streakWeeks: v.optional(v.number()),
  },
  handler: async (ctx, { userId, trigger, streakWeeks }) => {
    const award = async (badgeId: string) => {
      const existing = await ctx.db
        .query('userAchievements')
        .withIndex('by_user_badge', (q) => q.eq('userId', userId).eq('badgeId', badgeId))
        .first();
      if (!existing) {
        await ctx.db.insert('userAchievements', { userId, badgeId, unlockedAt: Date.now() });
      }
    };

    if (trigger === 'streak') {
      if ((streakWeeks ?? 0) >= 4) await award('four_week_streak');
      return;
    }

    const firstUse = FIRST_USE_BADGES[trigger];
    if (firstUse) await award(firstUse);

    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .collect();
    if (trigger === 'jobApplication') {
      if (jobs.length >= 1) await award('first_candidatura');
      if (jobs.length >= 5) await award('five_candidaturas');
    }

    if (trigger === 'cvRoast') {
      const roasts = await ctx.db
        .query('cvRoasts')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .order('desc')
        .take(1);
      if (roasts.length > 0 && roasts[0].analysis.overallScore >= 80) {
        await award('score_80');
      }
    }

    const [everyPrepTool, brandBoost] = await Promise.all([
      hasRunEveryPrepTool(ctx, userId),
      ctx.db
        .query('linkedinReviews')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    ]);
    if (everyPrepTool && brandBoost) await award('all_tools');
    if (jobs.length === 0) return;

    // Full prep: every step done for one application. A "tailored" one has a Mi CV or a cover letter made for it.
    const prep = await loadPrepIndex(ctx, userId);
    const fullPrepCount = jobs.filter((job) => prep.isFullyPrepared(job._id)).length;
    if (fullPrepCount >= 1) await award('full_prep');
    if (fullPrepCount >= 3) await award('three_full_preps');

    const tailored = (jobId: Doc<'jobApplications'>['_id']) => {
      const steps = prep.stepsOf(jobId);
      return steps.resume || steps.coverLetter;
    };
    for (const badgeId of outcomeBadges(jobs, tailored)) await award(badgeId);
  },
});
