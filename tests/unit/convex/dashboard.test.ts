// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('dashboard.getMyActivity', () => {
  it('returns recent job applications for journey progress', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'journey@test.com' }));
    await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId,
        company: 'Example Co',
        role: 'Engineer',
        status: 'saved',
        createdAt: 10,
        updatedAt: 10,
      }),
    );

    const activity = await t.withIdentity({ subject: userId as string }).query(api.dashboard.getMyActivity, {});

    expect(activity.jobApplications).toEqual([
      expect.objectContaining({
        company: 'Example Co',
        role: 'Engineer',
        status: 'saved',
        type: 'jobApplication',
      }),
    ]);
  });

  it('includes an empty job application list when signed out', async () => {
    const activity = await makeConvexTest().query(api.dashboard.getMyActivity, {});

    expect(activity.jobApplications).toEqual([]);
  });
});
