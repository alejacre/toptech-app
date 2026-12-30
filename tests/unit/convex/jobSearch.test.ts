// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { sanitizeEventProps } from '../../../convex/jobSearchEvents';
import { makeConvexTest } from '../_convex-test-setup';

async function setup() {
  const t = makeConvexTest();
  const [me, other] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'me@test.com' }),
    await ctx.db.insert('users', { email: 'other@test.com' }),
  ]);
  return {
    t,
    me,
    other,
    asMe: t.withIdentity({ subject: me as string }),
    asOther: t.withIdentity({ subject: other as string }),
  };
}

function letter(userId: Id<'users'>, jobApplicationId?: Id<'jobApplications'>) {
  return {
    userId,
    company: 'Acme',
    role: 'Engineer',
    tone: 'professional',
    locale: 'es',
    letter: 'Dear team',
    keyMatches: [],
    suggestions: [],
    jobApplicationId,
    createdAt: 1,
  };
}

async function addJob(
  t: ReturnType<typeof makeConvexTest>,
  userId: Id<'users'>,
  status: 'saved' | 'applied' = 'saved',
) {
  return t.run((ctx) =>
    ctx.db.insert('jobApplications', { userId, company: 'Acme', role: 'Engineer', status, createdAt: 1, updatedAt: 1 }),
  );
}

async function events(t: ReturnType<typeof makeConvexTest>) {
  return t.run((ctx) => ctx.db.query('featureEvents').collect());
}

describe('jobSearch.getNextAction', () => {
  it('returns null when signed out and the profile step for a new account', async () => {
    const { t, asMe } = await setup();
    expect(await t.query(api.jobSearch.getNextAction, {})).toBeNull();
    expect(await asMe.query(api.jobSearch.getNextAction, {})).toMatchObject({ key: 'profile', href: '/onboarding' });
  });

  it('reads only the caller’s applications', async () => {
    const { t, me, other, asMe } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('userProfiles', { userId: me, summary: 's', rawResponses: [], createdAt: 1, updatedAt: 1 }),
    );
    await addJob(t, other);
    // The other user's application does not make "add your first offer" go away.
    expect((await asMe.query(api.jobSearch.getNextAction, {}))?.kind).toBe('cvRoast');
  });
});

describe('jobSearch.dismissNextAction', () => {
  it('requires a session', async () => {
    const { t } = await setup();
    await expect(t.mutation(api.jobSearch.dismissNextAction, { key: 'profile' })).rejects.toThrow(/Not authenticated/);
  });

  it('hides the shown action, records completion, and moves to the next one', async () => {
    const { t, asMe } = await setup();
    await asMe.mutation(api.jobSearch.dismissNextAction, { key: 'profile' });
    expect((await asMe.query(api.jobSearch.getNextAction, {}))?.kind).toBe('cvRoast');
    expect((await events(t)).map((e) => [e.feature, e.event, e.metadata])).toEqual([
      ['jobSearch', 'next_action_completed', JSON.stringify({ kind: 'profile', source: 'dismiss' })],
    ]);
  });

  it('ignores keys that are not the action currently shown and rejects malformed keys', async () => {
    const { t, asMe } = await setup();
    await asMe.mutation(api.jobSearch.dismissNextAction, { key: 'brandBoost' });
    expect(await t.run((ctx) => ctx.db.query('jobSearchPreferences').collect())).toHaveLength(0);
    await expect(asMe.mutation(api.jobSearch.dismissNextAction, { key: '<script>' })).rejects.toThrow(/Invalid action/);
  });
});

describe('jobSearch.linkToolRun', () => {
  it('links the caller’s run to the caller’s application and counts it in the prep checklist', async () => {
    const { t, me, asMe } = await setup();
    const jobId = await addJob(t, me);
    const letterId = await t.run((ctx) => ctx.db.insert('coverLetters', letter(me)));

    await asMe.mutation(api.jobSearch.linkToolRun, {
      feature: 'coverLetter',
      resultId: letterId,
      jobApplicationId: jobId,
    });

    expect((await t.run((ctx) => ctx.db.get(letterId)))?.jobApplicationId).toBe(jobId);
    expect((await asMe.query(api.jobApplications.getPreparationStatus, { id: jobId }))?.coverLetter).toBe(true);
    expect((await events(t)).map((e) => e.event)).toContain('tool_run_linked_to_application');
  });

  it('refuses another user’s run or application, and never moves an already linked run', async () => {
    const { t, me, other, asMe } = await setup();
    const myJob = await addJob(t, me);
    const otherJob = await addJob(t, other);
    const otherLetter = await t.run((ctx) => ctx.db.insert('coverLetters', letter(other)));
    const myLetter = await t.run((ctx) => ctx.db.insert('coverLetters', letter(me)));
    const linkedLetter = await t.run((ctx) => ctx.db.insert('coverLetters', letter(me, myJob)));
    const secondJob = await addJob(t, me);

    await expect(
      asMe.mutation(api.jobSearch.linkToolRun, {
        feature: 'coverLetter',
        resultId: otherLetter,
        jobApplicationId: myJob,
      }),
    ).rejects.toThrow(/Result not found/);
    await expect(
      asMe.mutation(api.jobSearch.linkToolRun, {
        feature: 'coverLetter',
        resultId: myLetter,
        jobApplicationId: otherJob,
      }),
    ).rejects.toThrow(/Job application not found/);
    await expect(
      asMe.mutation(api.jobSearch.linkToolRun, { feature: 'cvRoast', resultId: myLetter, jobApplicationId: myJob }),
    ).rejects.toThrow(/Result not found/);
    await expect(
      asMe.mutation(api.jobSearch.linkToolRun, {
        feature: 'coverLetter',
        resultId: linkedLetter,
        jobApplicationId: secondJob,
      }),
    ).rejects.toThrow(/Already linked/);
  });
});

describe('jobSearchEvents', () => {
  it('requires a session to track', async () => {
    const { t } = await setup();
    await expect(t.mutation(api.jobSearchEvents.track, { event: 'badge_viewed' })).rejects.toThrow(/Not authenticated/);
  });

  it('persists only enumerated, allowlisted properties', async () => {
    const { t, asMe } = await setup();
    await asMe.mutation(api.jobSearchEvents.track, {
      event: 'next_action_clicked',
      props: { kind: 'tailorCv', company: 'Acme', note: 'free text with spaces' },
    });
    const [row] = await events(t);
    expect(row).toMatchObject({ feature: 'jobSearch', event: 'next_action_clicked', metadata: '{"kind":"tailorCv"}' });
  });

  it('caps client events per user per hour like featureEvents.track', async () => {
    const { t, asMe } = await setup();
    for (let i = 0; i < 125; i++) await asMe.mutation(api.jobSearchEvents.track, { event: 'badge_viewed' });
    expect(await events(t)).toHaveLength(120);
  });

  it('rejects events only the server records, so funnels cannot be faked', async () => {
    const { t, asMe } = await setup();
    for (const event of ['session_requested', 'application_status_changed', 'streak_week_kept'] as const) {
      await expect(
        // @ts-expect-error -- server-only events are not part of the client validator
        asMe.mutation(api.jobSearchEvents.track, { event }),
      ).rejects.toThrow(/Validator|validator|does not match/);
    }
    expect(await events(t)).toEqual([]);
  });

  it('drops values that are not short tokens', () => {
    expect(sanitizeEventProps({ kind: 'a b', weeks: 3, surface: 'home', feature: 'x'.repeat(41) })).toEqual({
      weeks: 3,
      surface: 'home',
    });
    expect(sanitizeEventProps({ email: 'me@test.com' })).toBeNull();
  });
});

describe('jobSearch.getToolPrefill', () => {
  it('returns null signed out and the caller’s own profile context', async () => {
    const { t, me, other, asMe } = await setup();
    expect(await t.query(api.jobSearch.getToolPrefill, {})).toBeNull();
    await t.run(async (ctx) => {
      await ctx.db.insert('userProfiles', {
        userId: me,
        summary: 's',
        rawResponses: [],
        structuredProfile: {
          seniorityLevel: 'Mid',
          yearsOfExperience: 4,
          keySkills: ['React', 'TypeScript'],
          targetRole: 'Frontend',
          aspirations: { targetRole: 'same' },
        },
        createdAt: 1,
        updatedAt: 1,
      });
      const base = { company: 'Acme', role: 'Engineer', status: 'saved' as const, createdAt: 1, updatedAt: 1 };
      await ctx.db.insert('jobApplications', { ...base, userId: other, location: 'Lisboa' });
      await ctx.db.insert('jobApplications', { ...base, userId: me, location: 'Madrid' });
    });

    expect(await asMe.query(api.jobSearch.getToolPrefill, {})).toEqual({
      targetRole: 'Frontend',
      seniority: 'Mid',
      currentSeniority: 'Mid',
      yearsOfExperience: 4,
      skills: ['React', 'TypeScript'],
      location: 'Madrid',
      latestResume: null,
    });
  });

  // The audit: Salary Radar's "Rol" stayed empty for a user with saved target roles and no profile.
  it('falls back to the first saved target role, never another user’s', async () => {
    const { t, me, other, asMe } = await setup();
    await t.run(async (ctx) => {
      const role = { titleKey: 'k', atsKeywords: [], createdAt: 1 };
      await ctx.db.insert('targetRoles', { ...role, userId: other, title: 'Designer' });
      await ctx.db.insert('targetRoles', { ...role, userId: me, title: 'Software Engineer' });
      await ctx.db.insert('targetRoles', { ...role, userId: me, title: 'Data Analyst' });
    });
    expect(await asMe.query(api.jobSearch.getToolPrefill, {})).toMatchObject({ targetRole: 'Software Engineer' });

    await t.run((ctx) =>
      ctx.db.insert('userProfiles', {
        userId: me,
        summary: 's',
        rawResponses: [],
        structuredProfile: { targetRole: 'Frontend' },
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    expect(await asMe.query(api.jobSearch.getToolPrefill, {})).toMatchObject({ targetRole: 'Frontend' });
  });

  it('prefers an explicit aspiration role over the current one', async () => {
    const { resolveTargetRole } = await import('../../../convex/jobSearch');
    expect(resolveTargetRole({ targetRole: 'Frontend', aspirations: { targetRole: 'Product Manager' } })).toBe(
      'Product Manager',
    );
    expect(resolveTargetRole(undefined)).toBeNull();
  });
});
