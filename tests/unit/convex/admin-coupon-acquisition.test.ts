// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';
import { SIGNUP_SCAN_LIMIT } from '../../../convex/acquisition';
import { COUPON_CHECKOUT_SCAN_LIMIT } from '../../../convex/admin';
import type { Id } from '../../../convex/_generated/dataModel';

function checkoutPayload(args: {
  userId?: Id<'users'>;
  customerId?: string;
  promotionCodeId?: string;
  amountDiscount?: number;
}): string {
  return JSON.stringify({
    data: {
      object: {
        customer: args.customerId,
        currency: 'eur',
        metadata: args.userId ? { appUserId: args.userId } : {},
        discounts: args.promotionCodeId ? [{ coupon: null, promotion_code: args.promotionCodeId }] : [],
        total_details: { amount_discount: args.amountDiscount ?? 0 },
      },
    },
  });
}

describe('admin.getCouponAcquisitionStats', () => {
  it('splits new users by coupon and deduplicates people across checkouts', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const { adminId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const couponUserId = await ctx.db.insert('users', { email: 'coupon@test.com', signupCompletedAt: now });
      // From before signupCompletedAt existed: its auth account proves the sign-up.
      const legacyUserId = await ctx.db.insert('users', { email: 'legacy@test.com' });
      await ctx.db.insert('authAccounts', { userId: legacyUserId, provider: 'google', providerAccountId: 'g-1' });
      const organicUserId = await ctx.db.insert('users', { email: 'organic@test.com', signupCompletedAt: now });

      await ctx.db.insert('stripeCustomers', {
        userId: legacyUserId,
        email: 'legacy@test.com',
        stripeCustomerId: 'cus_legacy',
        createdAt: now,
        updatedAt: now,
      });

      const events = [
        checkoutPayload({ userId: couponUserId, promotionCodeId: 'promo_direct', amountDiscount: 15000 }),
        checkoutPayload({ userId: couponUserId, promotionCodeId: 'promo_direct', amountDiscount: 15000 }),
        checkoutPayload({ customerId: 'cus_legacy', promotionCodeId: 'promo_legacy', amountDiscount: 2100 }),
        checkoutPayload({ userId: organicUserId }),
        '{invalid-json',
      ];

      for (const [index, rawPayload] of events.entries()) {
        await ctx.db.insert('billingEvents', {
          stripeEventId: `evt_${index}`,
          type: 'checkout.session.completed',
          status: 'processed',
          rawPayload,
          createdAt: now - index,
          processedAt: now,
        });
      }

      await ctx.db.insert('tableCounts', {
        tableName: `cvRoasts:user:${couponUserId}`,
        count: 2,
        updatedAt: now,
      });
      await ctx.db.insert('tableCounts', {
        tableName: `salaryAnalyses:user:${legacyUserId}`,
        count: 1,
        updatedAt: now,
      });
      await ctx.db.insert('tableCounts', {
        tableName: `cvRoasts:user:${organicUserId}`,
        count: 1,
        updatedAt: now,
      });

      await ctx.db.insert('billingEvents', {
        stripeEventId: 'evt_old',
        type: 'checkout.session.completed',
        status: 'processed',
        rawPayload: checkoutPayload({
          userId: organicUserId,
          promotionCodeId: 'promo_outside_window',
          amountDiscount: 100,
        }),
        createdAt: now - 8 * 24 * 60 * 60 * 1000,
        processedAt: now,
      });

      return { adminId };
    });

    const result = await t.withIdentity({ subject: adminId as string }).query(api.admin.getCouponAcquisitionStats, {
      days: 7,
    });

    expect(result.newUsers).toEqual({
      total: 3,
      withCoupon: 2,
      withoutCoupon: 1,
      couponSharePct: 66.7,
    });
    expect(result.checkouts).toEqual({
      linkedToNewUsers: 4,
      discounted: 3,
      malformedEvents: 1,
    });
    expect(result.usage.withCoupon).toMatchObject({
      users: 2,
      activeUsers: 2,
      activationRatePct: 100,
      totalUses: 3,
      averageUsesPerUser: 1.5,
      medianUsesPerUser: 1.5,
      usageDistribution: { zero: 0, one: 1, twoToFive: 1, sixOrMore: 0 },
      byFeature: {
        cvRoast: { uses: 2, users: 1 },
        salary: { uses: 1, users: 1 },
      },
    });
    expect(result.usage.withoutCoupon).toMatchObject({
      users: 1,
      activeUsers: 1,
      activationRatePct: 100,
      totalUses: 1,
      byFeature: {
        cvRoast: { uses: 1, users: 1 },
      },
    });
    expect(result.daily).toHaveLength(1);
    expect(result.daily[0]).toMatchObject({ total: 3, withCoupon: 2, withoutCoupon: 1 });
    expect(result.coupons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          promotionCodeId: 'promo_direct',
          uniqueUsers: 1,
          redemptions: 2,
          amountDiscount: 30000,
          currency: 'eur',
        }),
        expect.objectContaining({
          promotionCodeId: 'promo_legacy',
          uniqueUsers: 1,
          redemptions: 1,
          amountDiscount: 2100,
          currency: 'eur',
        }),
      ]),
    );
  });

  it('leaves out pending password sign-ups and seeded rows that never signed in', async () => {
    const t = makeConvexTest();
    const adminId = await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'pending@test.com', signupPendingVerification: true });
      await ctx.db.insert('users', { email: 'seeded@test.com', isTester: true });
      await ctx.db.insert('users', { email: 'real@test.com', signupCompletedAt: Date.now() });
      return ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
    });

    const result = await t.withIdentity({ subject: adminId as string }).query(api.admin.getCouponAcquisitionStats, {});

    expect(result.newUsers.total).toBe(1);
  });

  it('returns an empty split when no non-admin users were created in the window', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));

    const result = await t.withIdentity({ subject: adminId as string }).query(api.admin.getCouponAcquisitionStats, {});

    expect(result.newUsers).toEqual({
      total: 0,
      withCoupon: 0,
      withoutCoupon: 0,
      couponSharePct: 0,
    });
    expect(result.usage.withCoupon).toMatchObject({
      users: 0,
      activeUsers: 0,
      activationRatePct: 0,
      totalUses: 0,
      averageUsesPerUser: 0,
      averageUsesPerActiveUser: 0,
      medianUsesPerUser: 0,
    });
    expect(result.coupons).toEqual([]);
  });

  it('reads at most the signup bound, newest first, and says when it stopped early', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const adminId = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      for (let i = 0; i <= SIGNUP_SCAN_LIMIT; i += 1) {
        await ctx.db.insert('users', { email: `u${i}@test.com`, signupCompletedAt: now });
      }
      return adminId;
    });

    const result = await t.withIdentity({ subject: adminId as string }).query(api.admin.getCouponAcquisitionStats, {});

    expect(result.truncated).toBe(true);
    expect(result.newUsers.total).toBe(SIGNUP_SCAN_LIMIT);
  });

  it('reads at most the checkout bound, newest first, and says when it stopped early', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const adminId = await t.run(async (ctx) => {
      const buyerId = await ctx.db.insert('users', { email: 'buyer@test.com', signupCompletedAt: now });
      for (let i = 0; i <= COUPON_CHECKOUT_SCAN_LIMIT; i += 1) {
        // Only the newest and the oldest checkout carry a coupon of their own.
        const promotionCodeId =
          i === 0 ? 'promo_newest' : i === COUPON_CHECKOUT_SCAN_LIMIT ? 'promo_oldest' : undefined;
        await ctx.db.insert('billingEvents', {
          stripeEventId: `evt_bound_${i}`,
          type: 'checkout.session.completed',
          status: 'processed',
          rawPayload: checkoutPayload({ userId: buyerId, promotionCodeId, amountDiscount: promotionCodeId ? 100 : 0 }),
          createdAt: now - i,
          processedAt: now,
        });
      }
      return ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
    });

    const result = await t.withIdentity({ subject: adminId as string }).query(api.admin.getCouponAcquisitionStats, {});

    expect(result.truncated).toBe(true);
    const codes = result.coupons.map((coupon) => coupon.promotionCodeId);
    expect(codes).toContain('promo_newest');
    expect(codes).not.toContain('promo_oldest');
  });

  it('says the counts are complete when every signup was read', async () => {
    const t = makeConvexTest();
    const adminId = await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'real@test.com', signupCompletedAt: Date.now() });
      return ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
    });

    const result = await t.withIdentity({ subject: adminId as string }).query(api.admin.getCouponAcquisitionStats, {});

    expect(result.truncated).toBe(false);
    expect(result.newUsers.total).toBe(1);
  });

  it('rejects non-admin callers', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'user@test.com' }));

    await expect(
      t.withIdentity({ subject: userId as string }).query(api.admin.getCouponAcquisitionStats, { days: 7 }),
    ).rejects.toThrow(/Not authorized/);
  });
});
