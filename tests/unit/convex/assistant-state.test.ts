// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('assistant.getMyState', () => {
  it("returns only the caller's own applications, with prep and wishlist shown as saved", async () => {
    const t = makeConvexTest();
    const { mine, theirs } = await t.run(async (ctx) => {
      const mine = await ctx.db.insert('users', { email: 'me@test.com' });
      const theirs = await ctx.db.insert('users', { email: 'other@test.com' });
      const base = { role: 'Engineer', createdAt: 1, updatedAt: 1 };
      const myJob = await ctx.db.insert('jobApplications', {
        ...base,
        userId: mine,
        company: 'Mine',
        status: 'wishlist',
        referral: true,
      });
      await ctx.db.insert('jobApplications', { ...base, userId: theirs, company: 'Theirs', status: 'applied' });
      await ctx.db.insert('coverLetters', {
        userId: mine,
        jobApplicationId: myJob,
        company: 'Mine',
        role: 'Engineer',
        tone: 'professional',
        locale: 'es',
        letter: 'Hola',
        keyMatches: [],
        suggestions: [],
        createdAt: 2,
      });
      return { mine, theirs };
    });

    const state = await t.withIdentity({ subject: mine as string }).query(api.assistant.getMyState, {});
    expect(state?.jobs).toHaveLength(1);
    expect(state?.jobs[0]).toMatchObject({ company: 'Mine', status: 'saved', referral: true });
    expect(state?.jobs[0].prep).toMatchObject({ coverLetter: true, cvRoast: false });
    expect(state?.activity.jobApplications.map((j) => j.company)).toEqual(['Mine']);

    const other = await t.withIdentity({ subject: theirs as string }).query(api.assistant.getMyState, {});
    expect(other?.jobs.map((j) => j.company)).toEqual(['Theirs']);
    expect(await t.query(api.assistant.getMyState, {})).toBeNull();
  });
});
