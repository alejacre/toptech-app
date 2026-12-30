// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, runFeatureRowEffects } from '../_convex-test-setup';
import { completePersistedJob } from './_persisted-job';

const analysis = {
  atsScore: {
    score: 72,
    keywordsFound: ['TypeScript'],
    keywordsMissing: ['AWS'],
    formatIssues: [],
  },
  overallScore: 72,
  percentile: 'top 30%',
  sixSecondVerdict: 'Clear and relevant',
  sections: [{ name: 'Experience', score: 72, verdict: 'Relevant and concise' }],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'Strong fit',
};

describe('persisted CV roast milestone tracking', () => {
  it('completes the personal CV milestone once after a result is persisted', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'cv-milestone@example.com',
        isAdmin: true,
        createdAt: Date.now(),
      }),
    );
    const asUser = t.withIdentity({ subject: userId as string });
    const context = { feature: 'cvRoast' as const, cvContent: 'Synthetic CV content', brutalityLevel: 'balanced' };

    await asUser.mutation(api.milestones.updateMine, {
      key: 'cv_updated',
      status: 'in_progress',
    });
    expect((await asUser.query(api.milestones.getMyProgress, {})).milestones[0]).toMatchObject({
      status: 'in_progress',
    });

    await completePersistedJob(t, userId, context, analysis);
    await completePersistedJob(t, userId, context, analysis);
    await runFeatureRowEffects(t);

    const progress = await asUser.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((milestone) => milestone.type === 'cv')).toMatchObject({
      status: 'completed',
      source: 'student',
    });

    const state = await t.run(async (ctx) => ({
      milestones: await ctx.db
        .query('userMilestones')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      audits: await ctx.db.query('milestoneAuditEvents').collect(),
    }));
    expect(state.milestones.filter((milestone) => milestone.type === 'cv')).toHaveLength(1);
    expect(state.audits).toMatchObject([
      { event: 'created', fromStatus: 'available', toStatus: 'in_progress' },
      { event: 'transition', fromStatus: 'in_progress', toStatus: 'completed' },
    ]);
  });
});
