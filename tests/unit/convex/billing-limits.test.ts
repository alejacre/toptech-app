// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { FREE_PLAN_PER_FEATURE_LIMITS } from '@/lib/constants/plan-limits';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * getMyBillingProfile reports each tool's limit as the server applies it (plan
 * limit, or the admin override from userLimits), so the profile meters never
 * guess from static plan tables.
 */
describe('getMyBillingProfile limitByFeature', () => {
  it('reports the plan limit, and an admin grant on a tool the plan does not include', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'grant@test.com' });
      await ctx.db.insert('userLimits', { userId: id, coverLetterLimit: 2, isBlocked: false, updatedAt: Date.now() });
      return id;
    });

    const profile = await t.withIdentity({ subject: userId }).query(api.billing.getMyBillingProfile, {});

    expect(FREE_PLAN_PER_FEATURE_LIMITS.coverLetter).toBe(0);
    expect(profile?.entitlements.limitByFeature.coverLetter).toBe(2);
    expect(profile?.entitlements.remainingByFeature.coverLetter).toBe(2);
    expect(profile?.entitlements.limitByFeature.cvRoast).toBe(FREE_PLAN_PER_FEATURE_LIMITS.cvRoast);
  });

  it('reports no limit for an unlimited account', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));

    const profile = await t.withIdentity({ subject: userId }).query(api.billing.getMyBillingProfile, {});

    expect(profile?.entitlements.remainingByFeature.cvRoast).toBeNull();
    expect(profile?.entitlements.limitByFeature.cvRoast).toBeNull();
  });
});
