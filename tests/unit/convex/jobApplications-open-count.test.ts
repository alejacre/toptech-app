// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('jobApplications.getMyOpenCount', () => {
  it('counts only the caller’s applications that are not closed or rejected', async () => {
    const t = makeConvexTest();
    const [me, other] = await t.run(async (ctx) => [
      await ctx.db.insert('users', { email: 'me@test.com' }),
      await ctx.db.insert('users', { email: 'other@test.com' }),
    ]);
    await t.run(async (ctx) => {
      const base = { company: 'Acme', role: 'Engineer', createdAt: 1, updatedAt: 1 };
      await ctx.db.insert('jobApplications', { ...base, userId: me, status: 'saved' });
      await ctx.db.insert('jobApplications', { ...base, userId: me, status: 'applied' });
      await ctx.db.insert('jobApplications', { ...base, userId: me, status: 'closed' });
      await ctx.db.insert('jobApplications', { ...base, userId: me, status: 'rejected' });
      await ctx.db.insert('jobApplications', { ...base, userId: other, status: 'saved' });
    });

    expect(await t.withIdentity({ subject: me as string }).query(api.jobApplications.getMyOpenCount, {})).toBe(2);
  });

  it('returns 0 for an anonymous caller', async () => {
    const t = makeConvexTest();
    expect(await t.query(api.jobApplications.getMyOpenCount, {})).toBe(0);
  });
});
