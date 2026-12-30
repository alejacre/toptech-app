// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('jobApplications.getMyRecent', () => {
  it('bounds MCP-friendly job lists to the latest 50 rows', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'user@test.com' }));
    await t.run(async (ctx) => {
      for (let i = 0; i < 55; i++) {
        await ctx.db.insert('jobApplications', {
          userId,
          company: `Company ${i}`,
          role: 'Engineer',
          status: 'saved',
          createdAt: i,
          updatedAt: i,
        });
      }
    });

    const jobs = await t.withIdentity({ subject: userId as string }).query(api.jobApplications.getMyRecent, {});

    expect(jobs).toHaveLength(50);
    expect(jobs[0].company).toBe('Company 54');
    expect(jobs.at(-1)?.company).toBe('Company 5');
  });
});
