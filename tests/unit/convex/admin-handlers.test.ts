// @vitest-environment node
/**
 * Handler-level tests for convex/admin.ts.
 *
 * These cover the admin-gated mutations (setUserBlocked, updateUserLimits).
 * The security property we protect is: "only admins can block users or
 * change their feature limits." A regression in the admin check here could
 * give any logged-in user admin powers silently.
 *
 * ## Note on auth setup
 *
 * The admin handlers call `requireAdmin(ctx)` which internally calls
 * `getAuthUserId(ctx)` from @convex-dev/auth. convex-test supports the
 * Convex auth flow via `t.withIdentity(...)`, but the auth package also
 * needs an authAccounts row to resolve the user. To keep this simple we
 * seed the user row and set the identity subject to the user's _id — the
 * typical pattern for convex-test.
 */
import { describe, it, expect, vi } from 'vitest';
import { ConvexError } from 'convex/values';
import { getFunctionName } from 'convex/server';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';
import { PREMIUM_PLAN_PER_FEATURE_LIMITS } from '../../../src/lib/constants/plan-limits';

const DAY_MS = 24 * 60 * 60 * 1000;
const NINETY_DAYS_MS = 90 * DAY_MS;
const FIRST_PAGE = { numItems: 50, cursor: null };

describe('admin.setUserBlocked', () => {
  async function seedUsers() {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => {
      const aid = await ctx.db.insert('users', {
        email: 'admin@test.com',
        isAdmin: true,
      });
      const uid = await ctx.db.insert('users', {
        email: 'victim@test.com',
      });
      return { adminId: aid, userId: uid };
    });
    return { t, adminId, userId };
  }

  describe('auth gating', () => {
    it('throws when called with no identity', async () => {
      const { t, userId } = await seedUsers();
      await expect(t.mutation(api.admin.setUserBlocked, { userId, isBlocked: true })).rejects.toThrow(
        /Not authenticated/,
      );
    });

    it('throws when called by a non-admin user', async () => {
      const { t, userId } = await seedUsers();
      const asNonAdmin = t.withIdentity({ subject: userId as string, name: 'Non Admin' });
      await expect(asNonAdmin.mutation(api.admin.setUserBlocked, { userId, isBlocked: true })).rejects.toThrow(
        /Not authorized/,
      );
    });

    it('throws when the identity resolves to no user (orphan token)', async () => {
      const { t, userId } = await seedUsers();
      // Identity for a subject that doesn't exist
      const ghost = t.withIdentity({ subject: 'ghost_user_id' });
      await expect(ghost.mutation(api.admin.setUserBlocked, { userId, isBlocked: true })).rejects.toThrow();
    });
  });

  describe('happy path', () => {
    it('blocks a user and persists the reason', async () => {
      const { t, adminId, userId } = await seedUsers();
      const asAdmin = t.withIdentity({ subject: adminId as string });

      const result = await asAdmin.mutation(api.admin.setUserBlocked, {
        userId,
        isBlocked: true,
        reason: 'ToS violation',
      });

      expect(result).toEqual({ success: true, isBlocked: true });

      const limits = await t.run((ctx) =>
        ctx.db
          .query('userLimits')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .first(),
      );
      expect(limits?.isBlocked).toBe(true);
      expect(limits?.blockedReason).toBe('ToS violation');
    });

    it('unblocks a user and clears the reason', async () => {
      const { t, adminId, userId } = await seedUsers();
      // Seed an existing blocked state
      await t.run(async (ctx) => {
        await ctx.db.insert('userLimits', {
          userId,
          isBlocked: true,
          blockedReason: 'old reason',
          updatedAt: Date.now() - 1000,
        });
      });

      const asAdmin = t.withIdentity({ subject: adminId as string });
      await asAdmin.mutation(api.admin.setUserBlocked, { userId, isBlocked: false });

      const limits = await t.run((ctx) =>
        ctx.db
          .query('userLimits')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .first(),
      );
      expect(limits?.isBlocked).toBe(false);
      expect(limits?.blockedReason).toBeUndefined();
    });

    it('throws when the target userId does not exist', async () => {
      const { t, adminId } = await seedUsers();
      const asAdmin = t.withIdentity({ subject: adminId as string });
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      // Convex test will throw via ConvexError wrapping
      await expect(
        asAdmin.mutation(api.admin.setUserBlocked, {
          // @ts-expect-error — deliberately invalid id for the test
          userId: 'u_nonexistent',
          isBlocked: true,
        }),
      ).rejects.toThrow();

      consoleError.mockRestore();
    });
  });
});

describe('admin.updateUserLimits', () => {
  async function seedAdminAndUser() {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => {
      const aid = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const uid = await ctx.db.insert('users', { email: 'regular@test.com' });
      return { adminId: aid, userId: uid };
    });
    return { t, adminId, userId };
  }

  it('throws for a non-admin caller', async () => {
    const { t, userId } = await seedAdminAndUser();
    const asUser = t.withIdentity({ subject: userId as string });
    await expect(
      asUser.mutation(api.admin.updateUserLimits, {
        userId,
        cvRoastLimit: 100,
      }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('inserts a new userLimits row when none exists', async () => {
    const { t, adminId, userId } = await seedAdminAndUser();
    const asAdmin = t.withIdentity({ subject: adminId as string });

    await asAdmin.mutation(api.admin.updateUserLimits, {
      userId,
      cvRoastLimit: 99,
      salaryLimit: 50,
    });

    const limits = await t.run((ctx) =>
      ctx.db
        .query('userLimits')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    );
    expect(limits?.cvRoastLimit).toBe(99);
    expect(limits?.salaryLimit).toBe(50);
    expect(limits?.isBlocked).toBe(false);
  });

  it('patches an existing userLimits row without touching untouched fields', async () => {
    const { t, adminId, userId } = await seedAdminAndUser();

    await t.run(async (ctx) => {
      await ctx.db.insert('userLimits', {
        userId,
        cvRoastLimit: 10,
        salaryLimit: 20,
        isBlocked: true,
        blockedReason: 'do not touch',
        updatedAt: Date.now(),
      });
    });

    const asAdmin = t.withIdentity({ subject: adminId as string });
    await asAdmin.mutation(api.admin.updateUserLimits, {
      userId,
      cvRoastLimit: 999,
    });

    const limits = await t.run((ctx) =>
      ctx.db
        .query('userLimits')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    );
    expect(limits?.cvRoastLimit).toBe(999);
    expect(limits?.salaryLimit).toBe(20); // untouched
    expect(limits?.isBlocked).toBe(true); // untouched
    expect(limits?.blockedReason).toBe('do not touch'); // untouched
  });

  it.each([Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY])(
    'refuses %s as a limit and writes nothing',
    async (value) => {
      const { t, adminId, userId } = await seedAdminAndUser();
      const asAdmin = t.withIdentity({ subject: adminId as string });

      await expect(asAdmin.mutation(api.admin.updateUserLimits, { userId, cvRoastLimit: value })).rejects.toThrow(
        /cvRoastLimit must be a whole number of 0 or more, or null to clear it/,
      );
      const limits = await t.run((ctx) =>
        ctx.db
          .query('userLimits')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .first(),
      );
      expect(limits).toBeNull();
    },
  );

  it('accepts 0 as a limit', async () => {
    const { t, adminId, userId } = await seedAdminAndUser();
    await t.withIdentity({ subject: adminId as string }).mutation(api.admin.updateUserLimits, {
      userId,
      salaryLimit: 0,
    });
    const limits = await t.run((ctx) =>
      ctx.db
        .query('userLimits')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    );
    expect(limits?.salaryLimit).toBe(0);
  });

  it('treats null as "clear the limit" (removes admin override)', async () => {
    const { t, adminId, userId } = await seedAdminAndUser();

    await t.run(async (ctx) => {
      await ctx.db.insert('userLimits', {
        userId,
        cvRoastLimit: 500,
        isBlocked: false,
        updatedAt: Date.now(),
      });
    });

    const asAdmin = t.withIdentity({ subject: adminId as string });
    await asAdmin.mutation(api.admin.updateUserLimits, {
      userId,
      cvRoastLimit: null,
    });

    const limits = await t.run((ctx) =>
      ctx.db
        .query('userLimits')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    );
    expect(limits?.cvRoastLimit).toBeUndefined();
  });
});

describe('admin.getUsersWithCredits', () => {
  it.each([
    { planCode: 'pro_monthly_4900' as const, salary: 8, cvRoast: 8 },
    { planCode: 'elite_3m_500' as const, salary: 90, cvRoast: 60 },
    { planCode: 'elite_6m_1500' as const, salary: 90, cvRoast: 60 },
  ])('shows the $planCode per-feature limits the server enforces', async ({ planCode, salary, cvRoast }) => {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-credits@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', { email: 'subscriber@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode,
        status: 'active',
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return { adminId, userId };
    });

    const users = (
      await t
        .withIdentity({ subject: adminId as string })
        .query(api.admin.getUsersWithCredits, { paginationOpts: FIRST_PAGE })
    ).page;
    const user = users.find((row) => row.id === userId);

    expect(user?.credits.salary.limit).toBe(salary);
    expect(user?.credits.cvRoast.limit).toBe(cvRoast);
  });

  async function seedListed(user: { email: string; isTester?: boolean; testerActivatedAt?: number }) {
    const t = makeConvexTest();
    const ids = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-list@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', user);
      return { adminId, userId };
    });
    const row = async () => {
      const users = (
        await t
          .withIdentity({ subject: ids.adminId as string })
          .query(api.admin.getUsersWithCredits, { paginationOpts: FIRST_PAGE })
      ).page;
      return users.find((listed) => listed.id === ids.userId)!;
    };
    const entitlements = () =>
      t.withIdentity({ subject: `${ids.userId}|session` }).query(api.billing.getMyEntitlements, {});
    return { t, ...ids, row, entitlements };
  }

  it('shows no limit for an allowlisted account, even with an admin override', async () => {
    const { t, userId, row, entitlements } = await seedListed({ email: 'vip@example.com' });
    await t.run(async (ctx) => {
      await ctx.db.insert('whitelistedEmails', { email: 'vip@example.com', addedAt: Date.now() });
      await ctx.db.insert('userLimits', { userId, cvRoastLimit: 3, isBlocked: false, updatedAt: Date.now() });
    });

    const listed = await row();
    expect(listed.isWhitelisted).toBe(true);
    expect(listed.credits.cvRoast.limit).toBeNull();
    expect(Object.values(listed.credits).every((credit) => credit.limit === null)).toBe(true);
    expect((await entitlements()).limitByFeature.cvRoast).toBeNull();
  });

  it("shows a Follow-up user's limits as the server enforces them, override included", async () => {
    const { t, userId, row, entitlements } = await seedListed({ email: 'followup@example.com' });
    await t.run(async (ctx) => {
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'followup_monthly_1999',
        status: 'active',
        currentPeriodStart: Date.now() - DAY_MS,
        currentPeriodEnd: Date.now() + 20 * DAY_MS,
        createdAt: Date.now() - DAY_MS,
        updatedAt: Date.now(),
      });
      await ctx.db.insert('userLimits', { userId, salaryLimit: 7, isBlocked: false, updatedAt: Date.now() });
    });

    const listed = await row();
    const { limitByFeature } = await entitlements();
    expect(listed.planCode).toBe('followup_monthly_1999');
    expect(Object.fromEntries(Object.entries(listed.credits).map(([feature, c]) => [feature, c.limit]))).toEqual(
      limitByFeature,
    );
    expect(listed.credits.salary.limit).toBe(7);
  });

  it('shows an active tester the plan the server grants: unlimited Elite', async () => {
    const { t, userId, row, entitlements } = await seedListed({
      email: 'tester@example.com',
      isTester: true,
      testerActivatedAt: Date.now() - DAY_MS,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'followup_monthly_1999',
        status: 'active',
        currentPeriodStart: Date.now() - DAY_MS,
        currentPeriodEnd: Date.now() + 20 * DAY_MS,
        createdAt: Date.now() - DAY_MS,
        updatedAt: Date.now(),
      });
    });

    const listed = await row();
    expect(listed.planCode).toBe((await entitlements()).planCode);
    expect(listed.planCode).toBe('elite_6m_1500');
    expect(listed.credits.jobFit.limit).toBeNull();
  });

  it('counts the uses of every feature from its per-user counter', async () => {
    const { t, userId, row } = await seedListed({ email: 'counted@example.com' });
    await t.run(async (ctx) => {
      await ctx.db.insert('tableCounts', {
        tableName: `jobFitResults:user:${userId}`,
        count: 4,
        updatedAt: Date.now(),
      });
      await ctx.db.insert('tableCounts', { tableName: `selfMaps:user:${userId}`, count: 2, updatedAt: Date.now() });
    });

    const listed = await row();
    expect(listed.credits.jobFit.used).toBe(4);
    expect(listed.credits.selfMapping.used).toBe(2);
  });

  it("shows a blocked user's limits as the server grants them: 0, an override kept", async () => {
    const { t, userId, row, entitlements } = await seedListed({ email: 'blocked@example.com' });
    await t.run(async (ctx) => {
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        expiresAt: Date.now() + 80 * DAY_MS,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert('userLimits', { userId, salaryLimit: 9, isBlocked: true, updatedAt: Date.now() });
    });

    const listed = await row();
    const { limitByFeature } = await entitlements();
    expect(listed.isBlocked).toBe(true);
    expect(listed.credits.cvRoast.limit).toBe(0);
    expect(Object.fromEntries(Object.entries(listed.credits).map(([feature, c]) => [feature, c.limit]))).toEqual(
      limitByFeature,
    );
  });

  it('lists only the overrides the admin set, and the other features follow a later plan change', async () => {
    const { t, adminId, userId, row, entitlements } = await seedListed({ email: 'upgrade@example.com' });
    await t.withIdentity({ subject: adminId as string }).mutation(api.admin.updateUserLimits, {
      userId,
      linkedinLimit: 4,
    });
    expect((await row()).limitOverrides).toEqual({ linkedin: 4 });

    await t.run(async (ctx) => {
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        expiresAt: Date.now() + 80 * DAY_MS,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const { limitByFeature } = await entitlements();
    expect(limitByFeature.linkedin).toBe(4);
    expect(limitByFeature.cvRoast).toBe(PREMIUM_PLAN_PER_FEATURE_LIMITS.cvRoast);
    expect(limitByFeature.salary).toBe(PREMIUM_PLAN_PER_FEATURE_LIMITS.salary);
    expect((await row()).credits.cvRoast.limit).toBe(PREMIUM_PLAN_PER_FEATURE_LIMITS.cvRoast);
  });
});

describe('admin.updateUserLimits on every feature', () => {
  it.each([
    ['jobFitLimit', 'jobFit'],
    ['selfMappingLimit', 'selfMapping'],
  ] as const)('%s changes the limit getMyEntitlements reports', async (field, feature) => {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => ({
      adminId: await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }),
      userId: await ctx.db.insert('users', { email: 'regular@test.com' }),
    }));

    await t.withIdentity({ subject: adminId as string }).mutation(api.admin.updateUserLimits, { userId, [field]: 11 });

    const entitlements = await t
      .withIdentity({ subject: `${userId}|session` })
      .query(api.billing.getMyEntitlements, {});
    expect(entitlements.limitByFeature[feature]).toBe(11);
  });
});

describe('admin.resolveDuplicateOneOffEntitlement', () => {
  it('soft-cancels only the selected duplicate and supersedes its voucher record', async () => {
    const t = makeConvexTest();
    const { keepId, cancelId } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'duplicate@example.com' });
      const common = {
        userId,
        planCode: 'pro_3m_150' as const,
        status: 'active' as const,
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const keepId = await ctx.db.insert('billingSubscriptions', {
        ...common,
        stripeCheckoutSessionId: 'cs_keep',
      });
      const cancelId = await ctx.db.insert('billingSubscriptions', {
        ...common,
        stripeCheckoutSessionId: 'cs_cancel',
      });
      await ctx.db.insert('voucherRedemptions', {
        userId,
        planCode: 'pro_3m_150',
        stripeEventId: 'evt_cancel',
        stripeCheckoutSessionId: 'cs_cancel',
        amountDiscount: 15_000,
        status: 'confirmed',
        redeemedAt: Date.now(),
      });
      return { keepId, cancelId };
    });

    const result = await t.mutation(internal.admin.resolveDuplicateOneOffEntitlement, {
      keepSubscriptionId: keepId,
      cancelSubscriptionId: cancelId,
    });

    expect(result).toEqual({ success: true, kept: keepId, canceled: cancelId });
    const state = await t.run(async (ctx) => ({
      keep: await ctx.db.get(keepId),
      cancel: await ctx.db.get(cancelId),
      redemption: await ctx.db
        .query('voucherRedemptions')
        .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', 'cs_cancel'))
        .first(),
    }));
    expect(state.keep?.status).toBe('active');
    expect(state.cancel?.status).toBe('canceled');
    expect(state.redemption?.status).toBe('superseded');
    expect(state.redemption?.resolvedAt).toBeTypeOf('number');
  });

  it('is not part of the public API surface (internal, ops-only)', () => {
    // Public callers must not be able to soft-cancel a paid entitlement. The
    // generated public api has no such key, so this line fails to compile if
    // the mutation is ever made public again (tsc runs in CI).
    // @ts-expect-error resolveDuplicateOneOffEntitlement is internalMutation-only
    void api.admin.resolveDuplicateOneOffEntitlement;
    expect(getFunctionName(internal.admin.resolveDuplicateOneOffEntitlement)).toBe(
      'admin:resolveDuplicateOneOffEntitlement',
    );
  });
});

describe('admin.adminProvisionSubscription', () => {
  async function seedProvisioningUsers() {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => ({
      adminId: await ctx.db.insert('users', { email: 'admin-provision@example.com', isAdmin: true }),
      userId: await ctx.db.insert('users', { email: 'provision-target@example.com' }),
    }));
    return { t, userId, asAdmin: t.withIdentity({ subject: adminId as string }) };
  }

  it('is idempotent for the same Stripe evidence and applies shared one-off expiry', async () => {
    const { t, userId, asAdmin } = await seedProvisioningUsers();
    const args = {
      userId,
      stripeCustomerId: 'cus_manual1',
      stripeSubscriptionId: 'sub_manual1',
      stripeCheckoutSessionId: 'cs_test_manual1',
      planCode: 'pro_3m_150' as const,
    };

    const first = await asAdmin.mutation(api.admin.adminProvisionSubscription, args);
    const second = await asAdmin.mutation(api.admin.adminProvisionSubscription, args);

    expect(first).toMatchObject({ provisioned: true, idempotent: false, userId });
    expect(second).toMatchObject({
      provisioned: false,
      idempotent: true,
      userId,
      subscriptionId: first.subscriptionId,
    });
    const state = await t.run(async (ctx) => ({
      customers: await ctx.db.query('stripeCustomers').collect(),
      subscriptions: await ctx.db.query('billingSubscriptions').collect(),
    }));
    expect(state.customers).toHaveLength(1);
    expect(state.subscriptions).toHaveLength(1);
    expect(state.subscriptions[0]).toMatchObject({
      _id: first.subscriptionId,
      stripeCustomerId: 'cus_manual1',
      stripeSubscriptionId: 'sub_manual1',
      stripeCheckoutSessionId: 'cs_test_manual1',
      status: 'active',
    });
    expect(state.subscriptions[0].expiresAt).toBe(state.subscriptions[0].createdAt + NINETY_DAYS_MS);
  });

  it('fails closed on an existing active same-plan one-off without altering evidence', async () => {
    const { t, userId, asAdmin } = await seedProvisioningUsers();
    const existingId = await t.run(async (ctx) => {
      await ctx.db.insert('stripeCustomers', {
        userId,
        stripeCustomerId: 'cus_existing1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        stripeCustomerId: 'cus_existing1',
        stripeCheckoutSessionId: 'cs_existing1',
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    await expect(
      asAdmin.mutation(api.admin.adminProvisionSubscription, {
        userId,
        stripeCustomerId: 'cus_existing1',
        stripeCheckoutSessionId: 'cs_new1',
        planCode: 'pro_3m_150',
      }),
    ).rejects.toThrow('An active one-off entitlement already exists for this plan');

    const state = await t.run(async (ctx) => ({
      subscriptions: await ctx.db.query('billingSubscriptions').collect(),
      events: await ctx.db.query('billingEvents').collect(),
      existing: await ctx.db.get(existingId),
    }));
    expect(state.subscriptions).toHaveLength(1);
    expect(state.events).toHaveLength(0);
    expect(state.existing).toMatchObject({ status: 'active', stripeCheckoutSessionId: 'cs_existing1' });
  });

  it('allows new evidence after an older same-plan one-off has expired', async () => {
    const { t, userId, asAdmin } = await seedProvisioningUsers();
    await t.run(async (ctx) => {
      await ctx.db.insert('stripeCustomers', {
        userId,
        stripeCustomerId: 'cus_expired1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        stripeCustomerId: 'cus_expired1',
        stripeCheckoutSessionId: 'cs_expired1',
        expiresAt: Date.now() - 1,
        createdAt: Date.now() - NINETY_DAYS_MS,
        updatedAt: Date.now(),
      });
    });

    const result = await asAdmin.mutation(api.admin.adminProvisionSubscription, {
      userId,
      stripeCustomerId: 'cus_expired1',
      stripeCheckoutSessionId: 'cs_repurchase1',
      planCode: 'pro_3m_150',
    });

    expect(result).toMatchObject({ provisioned: true, idempotent: false });
    expect(await t.run((ctx) => ctx.db.query('billingSubscriptions').collect())).toHaveLength(2);
  });

  it('rejects malformed Stripe identifiers before persisting any billing rows', async () => {
    const { t, userId, asAdmin } = await seedProvisioningUsers();
    const invalidRequests = [
      { stripeCustomerId: 'customer_bad' },
      { stripeCustomerId: 'cus_valid1', stripeSubscriptionId: 'subscription_bad' },
      { stripeCustomerId: 'cus_valid1', stripeCheckoutSessionId: 'checkout_bad' },
    ];

    for (const invalid of invalidRequests) {
      await expect(
        asAdmin.mutation(api.admin.adminProvisionSubscription, {
          userId,
          planCode: 'pro_3m_150',
          ...invalid,
        }),
      ).rejects.toThrow(/Invalid Stripe/);
    }

    expect(await t.run((ctx) => ctx.db.query('stripeCustomers').collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('billingSubscriptions').collect())).toHaveLength(0);
  });

  it('rejects a Stripe customer already linked to another user', async () => {
    const { t, userId, asAdmin } = await seedProvisioningUsers();
    await t.run(async (ctx) => {
      const otherUserId = await ctx.db.insert('users', { email: 'other-stripe-owner@example.com' });
      await ctx.db.insert('stripeCustomers', {
        userId: otherUserId,
        stripeCustomerId: 'cus_otherowner1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    await expect(
      asAdmin.mutation(api.admin.adminProvisionSubscription, {
        userId,
        stripeCustomerId: 'cus_otherowner1',
        stripeCheckoutSessionId: 'cs_otherowner1',
        planCode: 'pro_3m_150',
      }),
    ).rejects.toThrow('Stripe customer is already linked to a different user');
    expect(await t.run((ctx) => ctx.db.query('billingSubscriptions').collect())).toHaveLength(0);
  });
});

describe('admin.backfillVoucherRedemptions', () => {
  it('backfills verified full-discount sessions idempotently', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-voucher@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', { email: 'voucher@example.com' });
      await ctx.db.insert('stripeCustomers', {
        userId,
        stripeCustomerId: 'cus_voucher',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert('billingEvents', {
        stripeEventId: 'evt_voucher',
        type: 'checkout.session.completed',
        status: 'processed',
        rawPayload: JSON.stringify({
          data: {
            object: {
              id: 'cs_voucher',
              customer: 'cus_voucher',
              metadata: { planCode: 'pro_3m_150' },
              amount_subtotal: 15_000,
              amount_total: 0,
              total_details: { amount_discount: 15_000 },
              discounts: [{ promotion_code: 'promo_voucher' }],
              currency: 'eur',
            },
          },
        }),
        createdAt: Date.now(),
        processedAt: Date.now(),
      });
      return adminId;
    });
    const first = await t.mutation(internal.admin.backfillVoucherRedemptions, { dryRun: false });
    const second = await t.mutation(internal.admin.backfillVoucherRedemptions, { dryRun: false });

    expect(first).toMatchObject({ eligible: 1, inserted: 1, unresolved: 0 });
    expect(second).toMatchObject({ eligible: 0, inserted: 0 });
    const rows = await t.run((ctx) => ctx.db.query('voucherRedemptions').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      stripeCheckoutSessionId: 'cs_voucher',
      promotionCodeId: 'promo_voucher',
      status: 'confirmed',
    });
  });
});

// Mark ConvexError usage so tests don't tree-shake the import
void ConvexError;

describe('admin.getRefundTarget', () => {
  async function seedRefundable(status: 'active' | 'canceled' | 'expired' = 'active') {
    const t = makeConvexTest();
    const ids = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-refund@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', { email: 'refund-target@example.com' });
      const subscriptionId = await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'followup_monthly_1999',
        status,
        stripeSubscriptionId: 'sub_refund',
        stripeCheckoutSessionId: 'cs_refund',
        stripeCustomerId: 'cus_refund',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return { adminId, userId, subscriptionId };
    });
    return { t, ...ids };
  }

  it('returns the Stripe ids an admin needs to refund an active purchase', async () => {
    const { t, adminId, subscriptionId } = await seedRefundable();

    const target = await t
      .withIdentity({ subject: adminId as string })
      .query(api.admin.getRefundTarget, { subscriptionId });

    expect(target).toEqual({ stripeSubscriptionId: 'sub_refund', stripeCheckoutSessionId: 'cs_refund' });
  });

  it('rejects non-admins', async () => {
    const { t, userId, subscriptionId } = await seedRefundable();

    await expect(
      t.withIdentity({ subject: userId as string }).query(api.admin.getRefundTarget, { subscriptionId }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('rejects a purchase that is no longer active', async () => {
    const { t, adminId, subscriptionId } = await seedRefundable('expired');

    await expect(
      t.withIdentity({ subject: adminId as string }).query(api.admin.getRefundTarget, { subscriptionId }),
    ).rejects.toThrow(/not active/);
  });

  it('returns the Stripe ids again when a retry finds the row already canceled', async () => {
    // First attempt refunded in Stripe; the refund webhook canceled the row
    // before the admin retried after a timeout.
    const { t, adminId, subscriptionId } = await seedRefundable('canceled');

    const target = await t
      .withIdentity({ subject: adminId as string })
      .query(api.admin.getRefundTarget, { subscriptionId });

    expect(target).toEqual({ stripeSubscriptionId: 'sub_refund', stripeCheckoutSessionId: 'cs_refund' });
  });
});

describe('admin.adminCancelWithRefund', () => {
  it('succeeds when the refund webhook already revoked the plan', async () => {
    const t = makeConvexTest();
    const { adminId, subscriptionId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-race@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', { email: 'race-target@example.com' });
      const subscriptionId = await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'canceled',
        stripeCheckoutSessionId: 'cs_race',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return { adminId, subscriptionId };
    });

    const result = await t
      .withIdentity({ subject: adminId as string })
      .mutation(api.admin.adminCancelWithRefund, { subscriptionId });

    expect(result).toEqual({ success: true });
    const sub = await t.run((ctx) => ctx.db.get(subscriptionId));
    expect(sub?.status).toBe('canceled');
  });

  it('rejects non-admins', async () => {
    const t = makeConvexTest();
    const { userId, subscriptionId } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'not-admin@example.com' });
      const subscriptionId = await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return { userId, subscriptionId };
    });

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.admin.adminCancelWithRefund, { subscriptionId }),
    ).rejects.toThrow(/Not authorized/);
  });
});
