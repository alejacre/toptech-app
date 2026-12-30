// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { goalProgress, planStreak, WEEK_MS, weekStartOf, type PlanActivity } from '../../../convex/lib/weeklyPlan';
import { CURRENT_WEEK_READ_CAP } from '../../../convex/jobSearch';
import { APPLICATION_COUNT_LIMIT } from '../../../convex/lib/jobApplicationStatus';
import { makeConvexTest } from '../_convex-test-setup';
import { cvAnalysis } from '../../fixtures/ai-output/feature-rows';

/**
 * The plan reads tool rows week by week through index ranges, only as many as
 * each week needs, and the prefill reads a bounded page of applications. The
 * results must match the plan computed over every row.
 */

type T = ReturnType<typeof makeConvexTest>;
// A Wednesday at noon, Madrid time.
const NOW = Date.UTC(2026, 11, 2, 11);
const DAY = 24 * 60 * 60 * 1000;

async function setup() {
  const t = makeConvexTest();
  const me = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'plan@example.com' });
    await ctx.db.insert('userProfiles', {
      userId,
      summary: 's',
      rawResponses: [],
      structuredProfile: { seniorityLevel: 'Senior' },
      createdAt: NOW - 20 * WEEK_MS,
      updatedAt: NOW,
    });
    return userId;
  });
  return { t, me, asMe: t.withIdentity({ subject: me as string }) };
}

const mockAnalysis = {
  overallScore: 80,
  percentile: 'top 20%',
  verdict: 'Clear',
  contentAnalysis: { score: 80, relevance: 'good', depth: 'good', examples: 'good', feedback: [] },
  structureAnalysis: { score: 80, starMethod: 'good', clarity: 'good', flow: 'good', feedback: [] },
  impactAnalysis: { score: 80, metrics: 'good', results: 'good', learnings: 'good', feedback: [] },
  companyFitAnalysis: { score: 80, alignment: 'good', values: [], feedback: [] },
  improvements: [],
  improvedResponse: 'Synthetic improved response',
  actionItems: [],
};

/** `perWeek[i]` mock interviews and roasts in the week `i` weeks before the current one (midweek). */
async function seedWeeks(t: T, userId: Id<'users'>, mocksPerWeek: number[], roastsPerWeek: number[]) {
  const current = weekStartOf(NOW);
  const at = (week: number, n: number) => weekStartOf(current - week * WEEK_MS + WEEK_MS / 2) + DAY + n * 60_000;
  const mocks: number[] = [];
  const roasts: number[] = [];
  await t.run(async (ctx) => {
    for (const [week, count] of mocksPerWeek.entries()) {
      for (let n = 0; n < count; n++) {
        mocks.push(at(week, n));
        await ctx.db.insert('mockInterviews', {
          userId,
          company: 'general',
          question: 'Tell me about yourself.',
          questionCategory: 'general',
          userResponse: 'Synthetic response',
          responseMethod: 'text',
          feedbackLevel: 'honest',
          analysis: mockAnalysis,
          createdAt: at(week, n),
        });
      }
    }
    for (const [week, count] of roastsPerWeek.entries()) {
      for (let n = 0; n < count; n++) {
        roasts.push(at(week, n));
        await ctx.db.insert('cvRoasts', {
          userId,
          cvContent: 'Synthetic',
          brutalityLevel: 'balanced',
          analysis: cvAnalysis,
          createdAt: at(week, n),
        });
      }
    }
  });
  return { mocks, roasts };
}

describe('plan activity reads', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    { name: 'a streak broken five weeks back', mocks: [5, 2, 3, 2, 2, 0, 2, 2], roasts: [1, 1, 1, 1, 1, 1, 1, 1] },
    { name: 'a current week not met yet', mocks: [1, 2, 2, 2, 1, 2], roasts: [1, 1, 1, 1, 1, 1] },
    { name: 'recent weeks unmet', mocks: [2, 0, 2, 0, 2], roasts: [0, 1, 1, 0, 1] },
    { name: 'a streak as long as the lookback', mocks: Array(30).fill(3), roasts: Array(30).fill(2) },
  ])('match the plan computed over every row: $name', async ({ mocks, roasts }) => {
    const { t, me, asMe } = await setup();
    const goals = [
      { type: 'interviewPrep', target: 2 },
      { type: 'cvReview', target: 1 },
    ] as const;
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [...goals] });
    const rows = await seedWeeks(t, me, mocks, roasts);

    const home = await asMe.query(api.jobSearch.getHome, {});

    const everything: PlanActivity = {
      sent: [],
      saved: [],
      mockInterviews: rows.mocks,
      cvRoasts: rows.roasts,
      manual: [],
    };
    const expected = planStreak([...goals], everything, NOW, NOW - 20 * WEEK_MS, 26);
    expect(home?.plan).toMatchObject({
      streak: expected.streak,
      currentMet: expected.currentMet,
      recent: expected.recent,
      goals: goalProgress([...goals], everything, weekStartOf(NOW)),
    });
  });

  it('counts every row of the current week, beyond the target', async () => {
    const { t, me, asMe } = await setup();
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [{ type: 'interviewPrep', target: 1 }] });
    await seedWeeks(t, me, [7], []);

    const home = await asMe.query(api.jobSearch.getHome, {});
    expect(home?.plan.goals).toEqual([expect.objectContaining({ type: 'interviewPrep', done: 7, met: true })]);
  });
});

describe('getToolPrefill', () => {
  it('takes the location of the latest application that has one', async () => {
    const { t, me, asMe } = await setup();
    await t.run(async (ctx) => {
      const base = { userId: me, role: 'PM', status: 'saved' as const, createdAt: 1, updatedAt: 1 };
      await ctx.db.insert('jobApplications', { ...base, company: 'Old', location: 'Sevilla' });
      await ctx.db.insert('jobApplications', { ...base, company: 'Recent', location: ' Madrid ' });
      await ctx.db.insert('jobApplications', { ...base, company: 'Latest' });
    });

    expect((await asMe.query(api.jobSearch.getToolPrefill, {}))?.location).toBe('Madrid');
  });
});

async function insertMocksAt(t: T, userId: Id<'users'>, stamps: number[]) {
  await t.run(async (ctx) => {
    for (const createdAt of stamps) {
      await ctx.db.insert('mockInterviews', {
        userId,
        company: 'general',
        question: 'Tell me about yourself.',
        questionCategory: 'general',
        userResponse: 'Synthetic response',
        responseMethod: 'text',
        feedbackLevel: 'honest',
        analysis: mockAnalysis,
        createdAt,
      });
    }
  });
}

describe('plan weeks across a clock change (Europe/Madrid)', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    {
      name: 'spring forward, Sunday 28 March 2027',
      // Wednesday 31 March 2027; the week before runs Mon 22 Mar 00:00 CET to Mon 29 Mar 00:00 CEST.
      now: Date.UTC(2027, 2, 31, 10),
      lastWeek: [Date.UTC(2027, 2, 21, 23), Date.UTC(2027, 2, 28, 21, 59)],
      thisWeek: [Date.UTC(2027, 2, 28, 22)],
      weekBefore: [Date.UTC(2027, 2, 21, 22, 59), Date.UTC(2027, 2, 18, 12)],
    },
    {
      name: 'fall back, Sunday 31 October 2027',
      // Wednesday 3 November 2027; the week before runs Mon 25 Oct 00:00 CEST to Mon 1 Nov 00:00 CET.
      now: Date.UTC(2027, 10, 3, 11),
      lastWeek: [Date.UTC(2027, 9, 24, 22), Date.UTC(2027, 9, 31, 22, 59)],
      thisWeek: [Date.UTC(2027, 9, 31, 23)],
      weekBefore: [Date.UTC(2027, 9, 24, 21, 59), Date.UTC(2027, 9, 20, 12)],
    },
  ])('counts each row in its Madrid week: $name', async ({ now, lastWeek, thisWeek, weekBefore }) => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const { t, me, asMe } = await setup();
    const goals = [{ type: 'interviewPrep', target: 2 }] as const;
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [...goals] });
    const stamps = [...lastWeek, ...thisWeek, ...weekBefore];
    await insertMocksAt(t, me, stamps);

    const home = await asMe.query(api.jobSearch.getHome, {});

    // The boundary rows land on the right side: one this week, two in each of the weeks before.
    expect(home?.plan.goals).toEqual([expect.objectContaining({ type: 'interviewPrep', done: 1, met: false })]);
    expect(home?.plan).toMatchObject({ currentMet: false, streak: 2 });
    const everything: PlanActivity = { sent: [], saved: [], mockInterviews: stamps, cvRoasts: [], manual: [] };
    const expected = planStreak([...goals], everything, now, NOW - 20 * WEEK_MS, 26);
    expect(home?.plan).toMatchObject({ streak: expected.streak, recent: expected.recent });
  });
});

describe('the current-week count cap', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('says when the count is only a lower bound', async () => {
    const { t, me, asMe } = await setup();
    await asMe.mutation(api.jobSearch.setWeeklyGoals, {
      goals: [
        { type: 'interviewPrep', target: 1 },
        { type: 'cvReview', target: 1 },
      ],
    });
    await seedWeeks(t, me, [CURRENT_WEEK_READ_CAP + 1], [3]);

    const goals = (await asMe.query(api.jobSearch.getHome, {}))?.plan.goals;
    expect(goals).toEqual([
      expect.objectContaining({ type: 'interviewPrep', done: CURRENT_WEEK_READ_CAP, met: true, doneCapped: true }),
      expect.objectContaining({ type: 'cvReview', done: 3, met: true }),
    ]);
    expect(goals?.[1]).not.toHaveProperty('doneCapped');
  });
});

describe('the open applications badge', () => {
  it('counts the same newest applications as the home when there are more than the limit', async () => {
    const { t, me, asMe } = await setup();
    await t.run(async (ctx) => {
      const row = (status: 'saved' | 'closed', at: number) => ({
        userId: me,
        company: 'Co',
        role: 'Engineer',
        status,
        createdAt: at,
        updatedAt: at,
      });
      // Oldest: five open applications that fall outside the newest APPLICATION_COUNT_LIMIT.
      for (let i = 0; i < 5; i++) await ctx.db.insert('jobApplications', row('saved', i));
      for (let i = 0; i < APPLICATION_COUNT_LIMIT - 3; i++)
        await ctx.db.insert('jobApplications', row('closed', 10 + i));
      for (let i = 0; i < 3; i++) await ctx.db.insert('jobApplications', row('saved', 10_000 + i));
    });

    const badge = await asMe.query(api.jobApplications.getMyOpenCount, {});
    const home = await asMe.query(api.jobSearch.getHome, {});

    expect(badge).toBe(3);
    expect(home?.openCount).toBe(badge);
  });
});
