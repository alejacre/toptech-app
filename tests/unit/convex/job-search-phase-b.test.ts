// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { outcomeBadges } from '../../../convex/achievements';
import { interviewSchedule, statusChangePatch } from '../../../convex/jobApplications';
import { channelFunnel } from '../../../convex/lib/jobApplicationFunnel';
import { PIPELINE_STATUSES, normalizeJobStatus } from '../../../src/lib/types/job-tracker';
import { makeConvexTest } from '../_convex-test-setup';

const DAY = 24 * 60 * 60 * 1000;
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = makeConvexTest();
  const [me, other, admin] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'me@test.com', name: 'Lucía Pérez' }),
    await ctx.db.insert('users', { email: 'other@test.com' }),
    await ctx.db.insert('users', { email: 'laura@test.com', isAdmin: true }),
  ]);
  return {
    t,
    me,
    other,
    admin,
    asMe: t.withIdentity({ subject: me as string }),
    asOther: t.withIdentity({ subject: other as string }),
    asAdmin: t.withIdentity({ subject: admin as string }),
  };
}

type T = ReturnType<typeof makeConvexTest>;

function events(t: T) {
  return t.run((ctx) => ctx.db.query('featureEvents').collect());
}

function badges(t: T, userId: Id<'users'>) {
  return t.run(async (ctx) =>
    (
      await ctx.db
        .query('userAchievements')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).map((b) => b.badgeId),
  );
}

describe('application status history and dates', () => {
  it('records history, stamps appliedAt once, and supports rejected', () => {
    const created = statusChangePatch(null, 'saved', 10);
    expect(created).toEqual({ status: 'saved', statusHistory: [{ status: 'saved', at: 10 }] });
    const applied = statusChangePatch({ status: 'saved', statusHistory: created.statusHistory }, 'applied', 20);
    expect(applied).toMatchObject({
      appliedAt: 20,
      statusHistory: [
        { status: 'saved', at: 10 },
        { status: 'applied', at: 20 },
      ],
    });
    const again = statusChangePatch(
      { status: 'applied', statusHistory: applied.statusHistory, appliedAt: 20 },
      'applied',
      30,
    );
    expect(again).toEqual({ status: 'applied' });
    expect(statusChangePatch({ status: 'applied', appliedAt: 20 }, 'rejected', 40).appliedAt).toBeUndefined();
    expect(statusChangePatch(null, 'applied', 50, 5).appliedAt).toBe(5);
  });

  it('keeps interview dates sorted and points interviewAt at the next one', () => {
    expect(interviewSchedule([30, 10, 30, 20], 15)).toEqual({ interviewDates: [10, 20, 30], interviewAt: 20 });
    expect(interviewSchedule([10], 15)).toEqual({ interviewDates: [10], interviewAt: 10 });
    expect(interviewSchedule([], 15)).toEqual({ interviewDates: [], interviewAt: undefined });
  });

  it('updates status with an applied date, records the event and awards outcome badges', async () => {
    const { t, me, asMe, asOther } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, { company: 'Glovo', role: 'FE', status: 'saved' });
    await expect(asOther.mutation(api.jobApplications.updateStatus, { id, status: 'applied' })).rejects.toThrow(
      /Not found/,
    );

    await asMe.mutation(api.jobApplications.updateStatus, { id, status: 'applied', appliedAt: 1_000 });
    const job = await t.run((ctx) => ctx.db.get(id));
    expect(job).toMatchObject({ status: 'applied', appliedAt: 1_000 });
    expect(job?.statusHistory?.map((h) => h.status)).toEqual(['saved', 'applied']);
    expect((await events(t)).find((e) => e.event === 'application_status_changed')?.metadata).toBe(
      JSON.stringify({ from: 'saved', to: 'applied' }),
    );
    expect(await badges(t, me)).toContain('first_applied');

    await asMe.mutation(api.jobApplications.setInterviewDates, { id, dates: [Date.now() + 3 * DAY] });
    const interviewing = await t.run((ctx) => ctx.db.get(id));
    expect(interviewing?.status).toBe('interviewing');
    expect(await badges(t, me)).toContain('first_real_interview');

    await asMe.mutation(api.jobApplications.updateStatus, { id, status: 'offer', offerOutcome: 'pending' });
    expect(await badges(t, me)).toContain('first_offer');
    await asMe.mutation(api.jobApplications.updateStatus, { id, status: 'rejected' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('rejected');
  });

  it('rejects out-of-range interview dates and too many of them', async () => {
    const { asMe } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, { company: 'A', role: 'B', status: 'applied' });
    await expect(
      asMe.mutation(api.jobApplications.setInterviewDates, { id, dates: [Date.now() + 400 * DAY] }),
    ).rejects.toThrow(/Invalid interview date/);
    await expect(
      asMe.mutation(api.jobApplications.setInterviewDates, {
        id,
        dates: Array.from({ length: 11 }, (_, i) => Date.now() + i),
      }),
    ).rejects.toThrow(/Too many/);
  });

  it('awards "5 tailored" only for sent applications with a Mi CV or letter made for them', () => {
    const jobs = Array.from({ length: 5 }, (_, i) => ({
      _id: `j${i}` as Id<'jobApplications'>,
      status: 'applied' as const,
      appliedAt: 1,
    }));
    expect(outcomeBadges(jobs, () => true)).toEqual(['first_applied', 'five_tailored']);
    expect(outcomeBadges(jobs, (id) => id !== 'j0')).toEqual(['first_applied']);
    expect(outcomeBadges([], () => true)).toEqual([]);
  });
});

describe('weekly plan mutations', () => {
  it('preserves manual progress recorded on both sides of the autumn clock change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-25T12:00:00Z'));
    const { t, me, asMe } = await setup();
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [{ type: 'networking', target: 4 }] });
    await t.run(async (ctx) => {
      const prefs = await ctx.db
        .query('jobSearchPreferences')
        .withIndex('by_user', (q) => q.eq('userId', me))
        .unique();
      await ctx.db.patch(prefs!._id, {
        manualProgress: [
          { weekStart: Date.parse('2026-10-18T22:00:00Z'), type: 'networking', count: 1 },
          { weekStart: Date.parse('2026-10-18T23:00:00Z'), type: 'networking', count: 2 },
        ],
      });
    });

    expect(await asMe.mutation(api.jobSearch.logManualGoal, { type: 'networking', delta: 1 })).toBe(4);
    expect((await asMe.query(api.jobSearch.getHome, {}))?.plan).toMatchObject({
      currentMet: true,
      goals: [{ type: 'networking', done: 4 }],
    });
  });

  it('validates edited goals and resets to profile defaults', async () => {
    const { asMe } = await setup();
    await expect(asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [{ type: 'hack', target: 1 }] })).rejects.toThrow(
      /Invalid goals/,
    );
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [{ type: 'applications', target: 4 }] });
    let home = await asMe.query(api.jobSearch.getHome, {});
    expect(home?.plan).toMatchObject({ isCustom: true, goals: [{ type: 'applications', target: 4, done: 0 }] });
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: null });
    home = await asMe.query(api.jobSearch.getHome, {});
    expect(home?.plan.isCustom).toBe(false);
    expect(home?.plan.goals.map((g) => g.type)).toEqual(['applications', 'interviewPrep']);
  });

  it('checks off networking by hand and records goal and streak events once', async () => {
    const { t, me, asMe } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('userProfiles', {
        userId: me,
        summary: 's',
        rawResponses: [],
        structuredProfile: { seniorityLevel: 'Senior' },
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    await asMe.mutation(api.jobSearch.setWeeklyGoals, { goals: [{ type: 'networking', target: 1 }] });
    await expect(asMe.mutation(api.jobSearch.logManualGoal, { type: 'applications', delta: 1 })).rejects.toThrow(
      /manual/,
    );
    expect(await asMe.mutation(api.jobSearch.logManualGoal, { type: 'networking', delta: 1 })).toBe(1);

    expect(await asMe.mutation(api.jobSearch.ackPlanProgress, {})).toEqual({
      newlyCompleted: ['networking'],
      streakKept: true,
    });
    expect(await asMe.mutation(api.jobSearch.ackPlanProgress, {})).toEqual({ newlyCompleted: [], streakKept: false });
    const names = (await events(t)).map((e) => e.event);
    expect(names.filter((n) => n === 'weekly_plan_goal_completed')).toHaveLength(1);
    expect(names.filter((n) => n === 'streak_week_kept')).toHaveLength(1);

    const home = await asMe.query(api.jobSearch.getHome, {});
    expect(home).toMatchObject({ firstName: 'Lucía', plan: { week: 1, streak: 1, currentMet: true } });
  });

  it('counts the search numbers and follow-ups from the caller’s rows only', async () => {
    const { t, me, other, asMe } = await setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = { company: 'Cabify', role: 'FE', createdAt: now - 10 * DAY, updatedAt: now - 9 * DAY };
      await ctx.db.insert('jobApplications', { ...base, userId: me, status: 'applied', appliedAt: now - 9 * DAY });
      await ctx.db.insert('jobApplications', { ...base, userId: me, status: 'saved' });
      await ctx.db.insert('jobApplications', { ...base, userId: other, status: 'offer' });
    });
    const home = await asMe.query(api.jobSearch.getHome, {});
    expect(home?.numbers).toEqual({ saved: 1, applied: 1, interviews: 0, offers: 0 });
    expect(home?.followUps).toEqual([expect.objectContaining({ company: 'Cabify', days: 9 })]);
    expect(home?.applications.find((a) => a.status === 'applied')?.followUpDue).toBe(true);
  });
});

// The audit saw "Aplicadas 5" on the numbers and "Aplicadas 3" in the /applications
// filter: the numbers count every application sent (as the Desglose funnel does),
// the filter only the ones still waiting at "applied".
describe('getHome counters', () => {
  it('counts every application, not only the latest 50 it lists', async () => {
    const { t, me, asMe } = await setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 55; i++) {
        await ctx.db.insert('jobApplications', {
          userId: me,
          company: `C${i}`,
          role: 'FE',
          status: 'saved',
          createdAt: now - i,
          updatedAt: now - i,
        });
      }
    });
    const home = await asMe.query(api.jobSearch.getHome, {});
    expect(home?.openCount).toBe(55);
    expect(home?.numbers.saved).toBe(55);
    expect(await asMe.query(api.jobApplications.getMyOpenCount, {})).toBe(55);
  });

  it('counts sent, interviewed and offers like the Desglose funnel, and open like the sidebar', async () => {
    const { t, me, asMe } = await setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = { userId: me, role: 'FE', createdAt: now, updatedAt: now };
      await ctx.db.insert('jobApplications', { ...base, company: 'A', status: 'saved' });
      await ctx.db.insert('jobApplications', { ...base, company: 'B', status: 'preparing' });
      await ctx.db.insert('jobApplications', { ...base, company: 'C', status: 'applied', appliedAt: now });
      await ctx.db.insert('jobApplications', { ...base, company: 'D', status: 'interviewing', appliedAt: now });
      await ctx.db.insert('jobApplications', {
        ...base,
        company: 'E',
        status: 'rejected',
        appliedAt: now,
        statusHistory: [{ status: 'interviewing', at: now }],
      });
      await ctx.db.insert('jobApplications', { ...base, company: 'F', status: 'offer', appliedAt: now });
      await ctx.db.insert('jobApplications', { ...base, company: 'G', status: 'closed' });
    });
    const home = await asMe.query(api.jobSearch.getHome, {});
    const docs = await t.run((ctx) => ctx.db.query('jobApplications').collect());
    const { total } = channelFunnel(docs);

    expect(home?.numbers).toEqual({ saved: 2, applied: 4, interviews: 3, offers: 1 });
    expect(home?.numbers).toMatchObject({ applied: total.sent, interviews: total.interviewed, offers: total.offers });
    expect(home?.openCount).toBe(await asMe.query(api.jobApplications.getMyOpenCount, {}));
    expect(home?.openCount).toBe(5);
  });
  it('counts a legacy "interview" row as open, like the Activas tab', async () => {
    const { t, me, asMe } = await setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = { userId: me, role: 'FE', createdAt: now, updatedAt: now, appliedAt: now };
      await ctx.db.insert('jobApplications', { ...base, company: 'A', status: 'interview' });
      await ctx.db.insert('jobApplications', { ...base, company: 'B', status: 'rejected' });
    });
    const docs = await t.run((ctx) => ctx.db.query('jobApplications').collect());
    const activeTab = docs.filter((job) => PIPELINE_STATUSES.includes(normalizeJobStatus(job.status))).length;
    const home = await asMe.query(api.jobSearch.getHome, {});

    expect(activeTab).toBe(1);
    expect(home?.openCount).toBe(activeTab);
    expect(await asMe.query(api.jobApplications.getMyOpenCount, {})).toBe(activeTab);
    expect(home?.numbers).toMatchObject({ applied: 2, interviews: 1 });
  });

  it('does not count an application moved back to "Por enviar" as both saved and sent', async () => {
    const { t, me, asMe } = await setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = { userId: me, role: 'FE', createdAt: now, updatedAt: now };
      await ctx.db.insert('jobApplications', { ...base, company: 'A', status: 'saved' });
      await ctx.db.insert('jobApplications', { ...base, company: 'B', status: 'saved', appliedAt: now - DAY });
      await ctx.db.insert('jobApplications', {
        ...base,
        company: 'C',
        status: 'preparing',
        statusHistory: [
          { status: 'applied', at: now - DAY },
          { status: 'preparing', at: now },
        ],
      });
    });
    const home = await asMe.query(api.jobSearch.getHome, {});
    expect(home?.numbers).toEqual({ saved: 1, applied: 2, interviews: 0, offers: 0 });
  });
});

describe('reminder settings', () => {
  it('is on by default, per user, and requires a session to change', async () => {
    const { t, asMe, asOther } = await setup();
    expect(await t.query(api.jobSearch.getReminderSettings, {})).toBeNull();
    await expect(t.mutation(api.jobSearch.setRemindersOn, { on: false })).rejects.toThrow(/Not authenticated/);
    expect(await asMe.query(api.jobSearch.getReminderSettings, {})).toEqual({
      remindersOn: true,
      addressSuppressed: false,
      firstPlanPending: false,
    });
    await asMe.mutation(api.jobSearch.setRemindersOn, { on: false });
    expect(await asMe.query(api.jobSearch.getReminderSettings, {})).toEqual({
      remindersOn: false,
      addressSuppressed: false,
      firstPlanPending: false,
    });
    expect(await asOther.query(api.jobSearch.getReminderSettings, {})).toEqual({
      remindersOn: true,
      addressSuppressed: false,
      firstPlanPending: false,
    });
  });
});
