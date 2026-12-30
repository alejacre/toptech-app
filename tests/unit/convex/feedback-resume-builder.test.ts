// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';

describe('feedback for Mi CV', () => {
  // feedback.submit is written through the server bridge (/api/feedback).
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = TEST_BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('accepts, lists, filters and counts the resumeBuilder feature', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    const asAdmin = t.withIdentity({ subject: adminId as string });

    await asAdmin.mutation(api.feedback.submit, {
      bridgeSecret: TEST_BRIDGE_SECRET,
      message: 'The proposals were grounded and easy to accept.',
      feature: 'resumeBuilder',
      pageUrl: '/es/resume-builder/doc_1',
    });
    await asAdmin.mutation(api.feedback.submit, {
      bridgeSecret: TEST_BRIDGE_SECRET,
      message: 'The roast could be harsher, honestly.',
      feature: 'cvRoast',
      pageUrl: '/es/cv-roast',
    });

    const onlyResume = await asAdmin.query(api.feedback.list, { feature: 'resumeBuilder' });
    expect(onlyResume).toHaveLength(1);
    expect(onlyResume[0].feature).toBe('resumeBuilder');

    const stats = await asAdmin.query(api.feedback.getStats, {});
    expect(stats.byFeature).toMatchObject({ resumeBuilder: 1, cvRoast: 1 });
  });
});
