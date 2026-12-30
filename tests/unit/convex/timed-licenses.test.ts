// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { ACCOUNT_TABLES } from '../../../convex/lib/accountData';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  accountFreeAllowanceExclusions,
  getFeatureUsageCount,
  getUserEntitlements,
  loadBillingAccount,
} from '../../../convex/lib/billingHelpers';
import {
  findUserTimedLicense,
  mergeWindows,
  seatsTaken,
  TIMED_LICENSE_DURATION_MS,
} from '../../../convex/lib/timedLicenses';
import { clipToAccessEnd, computeVoiceQuota, resolveVoiceQuota } from '../../../convex/lib/voiceQuota';
import { FREE_PLAN_PER_FEATURE_LIMITS, LIVE_PASS_PER_FEATURE_LIMITS } from '@/lib/constants/plan-limits';
import { mockDb, mockFeatureRow, DEFAULT_USER_ID } from '../../helpers/convex-mock-factory';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

const T0 = Date.UTC(2027, 0, 20, 21, 30); // 22:30 Madrid
const HOUR = 60 * 60 * 1000;
const FIRST_PAGE = { numItems: 50, cursor: null };

async function seed() {
  const t = makeConvexTest();
  const ids = await t.run(async (ctx) => ({
    adminId: await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }),
    userId: await ctx.db.insert('users', { email: 'student@example.com' }),
    otherId: await ctx.db.insert('users', { email: 'other@example.com' }),
  }));
  return { t, ...ids };
}

async function createLicense(t: ConvexTestHarness, adminId: Id<'users'>, seats = 2, startsAt = T0) {
  return asUser(t, adminId).mutation(api.timedLicenses.create, { name: 'Charla Laura', startsAt, seats });
}

function seatsOf(t: ConvexTestHarness, id: Id<'timedLicenses'>) {
  return t.run(async (ctx) => {
    const license = await ctx.db.get(id);
    if (!license) throw new Error('licence not found');
    return seatsTaken(ctx.db, license);
  });
}

function entitlementsAt(t: ConvexTestHarness, userId: Id<'users'>, now: number) {
  return t.run((ctx) => getUserEntitlements(ctx.db, userId, null, now));
}

describe('timed licences', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 - 24 * HOUR);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('create', () => {
    it('is admin-only and fixes the end two hours after the start', async () => {
      const { t, adminId, userId } = await seed();
      await expect(
        asUser(t, userId).mutation(api.timedLicenses.create, { name: 'X talk', startsAt: T0, seats: 5 }),
      ).rejects.toThrow(/Not authorized/);
      const { id, code } = await createLicense(t, adminId, 5);
      const row = await t.run((ctx) => ctx.db.get(id));
      expect(row?.endsAt).toBe(T0 + TIMED_LICENSE_DURATION_MS);
      expect(TIMED_LICENSE_DURATION_MS).toBe(2 * HOUR);
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{10}$/);
    });

    it('rejects seats outside 1-500', async () => {
      const { t, adminId } = await seed();
      const asAdmin = asUser(t, adminId);
      for (const seats of [0, 501, 1.5]) {
        await expect(asAdmin.mutation(api.timedLicenses.create, { name: 'Talk', startsAt: T0, seats })).rejects.toThrow(
          /Seats/,
        );
      }
    });
  });

  describe('create window', () => {
    it('accepts a start under 2 h ago and rejects one whose window is already over', async () => {
      const { t, adminId } = await seed();
      vi.setSystemTime(T0);
      const asAdmin = asUser(t, adminId);
      const ok = await asAdmin.mutation(api.timedLicenses.create, { name: 'Talk', startsAt: T0 - HOUR, seats: 1 });
      expect((await t.run((ctx) => ctx.db.get(ok.id)))?.phase).toBe('active');
      await expect(
        asAdmin.mutation(api.timedLicenses.create, { name: 'Talk', startsAt: T0 - 2 * HOUR, seats: 1 }),
      ).rejects.toThrow(/already be over/);
    });

    it('schedules the phase patches at the start and the end', async () => {
      const { t, adminId } = await seed();
      const { id } = await createLicense(t, adminId);
      expect((await t.run((ctx) => ctx.db.get(id)))?.phase).toBe('upcoming');
      const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
      expect(jobs.map((job) => [job.scheduledTime, job.args[0]])).toEqual([
        [T0, { licenseId: id, phase: 'active' }],
        [T0 + TIMED_LICENSE_DURATION_MS, { licenseId: id, phase: 'ended' }],
      ]);
      await t.mutation(internal.timedLicenses.markPhase, { licenseId: id, phase: 'active' });
      expect((await t.run((ctx) => ctx.db.get(id)))?.phase).toBe('active');
    });
  });

  describe('redeem', () => {
    it('works before the start and is idempotent per user', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId, 1);
      const asStudent = asUser(t, userId);
      await asStudent.mutation(api.timedLicenses.redeem, { code: code.toLowerCase() });
      await asStudent.mutation(api.timedLicenses.redeem, { code });
      const rows = await t.run((ctx) => ctx.db.query('timedLicenseRedemptions').collect());
      expect(rows).toHaveLength(1);
      expect(await asStudent.query(api.timedLicenses.getByCodeForMe, { code })).toMatchObject({
        state: 'upcoming',
        alreadyRedeemed: true,
      });
    });

    it('stops at the seat count', async () => {
      const { t, adminId, userId, otherId } = await seed();
      const { code } = await createLicense(t, adminId, 1);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await expect(asUser(t, otherId).mutation(api.timedLicenses.redeem, { code })).rejects.toThrow(/no seats/);
      expect(await asUser(t, otherId).query(api.timedLicenses.getByCodeForMe, { code })).toMatchObject({
        state: 'full',
        alreadyRedeemed: false,
      });
    });

    it('lets only an admin cancel a licence', async () => {
      const { t, adminId, userId } = await seed();
      const { id } = await createLicense(t, adminId);
      await expect(asUser(t, userId).mutation(api.timedLicenses.revoke, { licenseId: id })).rejects.toThrow(
        /Not authorized/,
      );
      expect((await t.run((ctx) => ctx.db.get(id)))?.revokedAt).toBeUndefined();
    });

    it('refuses an ended, revoked or unknown licence', async () => {
      const { t, adminId, userId } = await seed();
      const { id, code } = await createLicense(t, adminId);
      const asStudent = asUser(t, userId);
      await expect(asStudent.mutation(api.timedLicenses.redeem, { code: 'ABCDEFGHJK' })).rejects.toThrow(/not valid/);
      expect(await asStudent.query(api.timedLicenses.getByCodeForMe, { code: 'nope' })).toMatchObject({
        state: 'invalid',
      });

      vi.setSystemTime(T0 + TIMED_LICENSE_DURATION_MS);
      await expect(asStudent.mutation(api.timedLicenses.redeem, { code })).rejects.toThrow(/already ended/);

      vi.setSystemTime(T0);
      await asUser(t, adminId).mutation(api.timedLicenses.revoke, { licenseId: id });
      await expect(asStudent.mutation(api.timedLicenses.redeem, { code })).rejects.toThrow(/cancelled/);
    });

    it('requires a signed-in user', async () => {
      const { t, adminId } = await seed();
      const { code } = await createLicense(t, adminId);
      await expect(t.mutation(api.timedLicenses.redeem, { code })).rejects.toThrow(/Not authenticated/);
    });
  });

  describe('entitlements', () => {
    it('grant live_pass only inside the window', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });

      expect((await entitlementsAt(t, userId, T0 - 1)).planCode).toBe('free');
      const during = await entitlementsAt(t, userId, T0);
      expect(during).toMatchObject({
        planCode: 'live_pass',
        modelTier: 'sonnet',
        canUsePremium: true,
        usageWindow: 'subscription',
        subscriptionStartAt: T0,
        expiresAt: T0 + TIMED_LICENSE_DURATION_MS,
        perFeatureLimits: LIVE_PASS_PER_FEATURE_LIMITS,
      });
      expect((await entitlementsAt(t, userId, T0 + TIMED_LICENSE_DURATION_MS - 1)).planCode).toBe('live_pass');
      expect((await entitlementsAt(t, userId, T0 + TIMED_LICENSE_DURATION_MS)).planCode).toBe('free');
    });

    it('do nothing for a revoked licence or for someone who did not redeem', async () => {
      const { t, adminId, userId, otherId } = await seed();
      const { id, code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      expect((await entitlementsAt(t, otherId, T0 + HOUR)).planCode).toBe('free');
      await asUser(t, adminId).mutation(api.timedLicenses.revoke, { licenseId: id });
      expect((await entitlementsAt(t, userId, T0 + HOUR)).planCode).toBe('free');
    });

    it('leave an active paid plan in charge', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await t.run((ctx) =>
        ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'elite_3m_500',
          status: 'active',
          expiresAt: T0 + 30 * 24 * HOUR,
          createdAt: T0 - HOUR,
          updatedAt: T0 - HOUR,
        }),
      );
      expect((await entitlementsAt(t, userId, T0 + HOUR)).planCode).toBe('elite_3m_500');
    });

    it('leave any active paid plan in charge, follow-up included', async () => {
      const { t, adminId, userId, otherId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await asUser(t, otherId).mutation(api.timedLicenses.redeem, { code });
      const subscribe = (who: Id<'users'>, planCode: 'followup_monthly_1999' | 'pro_3m_150') =>
        t.run((ctx) =>
          ctx.db.insert('billingSubscriptions', {
            userId: who,
            planCode,
            status: 'active',
            currentPeriodEnd: T0 + 20 * 24 * HOUR,
            expiresAt: T0 + 20 * 24 * HOUR,
            createdAt: T0 - 5 * 24 * HOUR,
            updatedAt: T0 - 5 * 24 * HOUR,
          }),
        );
      await subscribe(userId, 'followup_monthly_1999');
      await subscribe(otherId, 'pro_3m_150');
      expect((await entitlementsAt(t, userId, T0 + HOUR)).planCode).toBe('followup_monthly_1999');
      expect((await entitlementsAt(t, otherId, T0 + HOUR)).planCode).toBe('pro_3m_150');
    });

    it('treat overlapping licences as one pass', async () => {
      const { t, adminId, userId } = await seed();
      const first = await createLicense(t, adminId, 1, T0);
      const second = await createLicense(t, adminId, 1, T0 + HOUR);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code: first.code });
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code: second.code });
      expect(await entitlementsAt(t, userId, T0 + 2.5 * HOUR)).toMatchObject({
        planCode: 'live_pass',
        subscriptionStartAt: T0,
        expiresAt: T0 + HOUR + TIMED_LICENSE_DURATION_MS,
      });
      expect(
        mergeWindows([
          { from: 5, to: 7 },
          { from: 0, to: 2 },
          { from: 1, to: 3 },
        ]),
      ).toEqual([
        { from: 0, to: 3 },
        { from: 5, to: 7 },
      ]);
      // Back-to-back talks stay two passes.
      expect(
        mergeWindows([
          { from: 0, to: 2 },
          { from: 2, to: 4 },
        ]),
      ).toEqual([
        { from: 0, to: 2 },
        { from: 2, to: 4 },
      ]);
    });

    it('replace a lapsed plan during the window', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await t.run((ctx) =>
        ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'pro_3m_150',
          status: 'active',
          expiresAt: T0 - HOUR,
          createdAt: T0 - 100 * 24 * HOUR,
          updatedAt: T0 - 100 * 24 * HOUR,
        }),
      );
      expect((await entitlementsAt(t, userId, T0 + HOUR)).planCode).toBe('live_pass');
    });

    it('stay zeroed for a blocked user', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      const limits = await t.run(async (ctx) => {
        const id = await ctx.db.insert('userLimits', { userId, isBlocked: true, updatedAt: T0 });
        return ctx.db.get(id);
      });
      const result = await t.run((ctx) => getUserEntitlements(ctx.db, userId, limits, T0 + HOUR));
      expect(result.featureLimit).toBe(0);
      expect(Object.values(result.perFeatureLimits ?? {}).every((n) => n === 0)).toBe(true);
    });
  });

  describe('one evaluation', () => {
    /** The db with a count of the licence-redemption scans it serves. */
    function countingDb<D extends { query: (table: never) => unknown }>(db: D) {
      const scans = { count: 0 };
      const proxy = new Proxy(db, {
        get(target, key, receiver) {
          if (key !== 'query') return Reflect.get(target, key, receiver);
          return (table: string) => {
            if (table === 'timedLicenseRedemptions') scans.count += 1;
            return (target.query as (name: string) => unknown)(table);
          };
        },
      });
      return { db: proxy, scans };
    }

    it('reads the held licences once for the voice quota and the Free allowance', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      const at = T0 + 3 * HOUR;
      const scans = await t.run(async (ctx) => {
        const counted = countingDb(ctx.db);
        await resolveVoiceQuota(counted.db, userId, at);
        const voice = counted.scans.count;
        counted.scans.count = 0;
        const account = await loadBillingAccount(counted.db, userId, at);
        await getFeatureUsageCount(
          counted.db,
          userId,
          'cvRoast',
          'lifetime',
          at,
          undefined,
          Infinity,
          await accountFreeAllowanceExclusions(counted.db, userId, account, at),
        );
        return { voice, feature: counted.scans.count };
      });
      // heldLicenseWindows scans redemptions twice (running and ended); once per evaluation.
      expect(scans).toEqual({ voice: 2, feature: 2 });
    });
  });

  describe('Free allowance after a pass', () => {
    it('does not count uses made inside a pass window', async () => {
      const license = { _id: 'lic_1', startsAt: T0, endsAt: T0 + TIMED_LICENSE_DURATION_MS };
      const db = mockDb({
        timedLicenses: [license],
        timedLicenseRedemptions: [
          { _id: 'red_1', userId: DEFAULT_USER_ID, licenseId: 'lic_1', startsAt: T0, endsAt: license.endsAt },
        ],
        cvRoasts: [mockFeatureRow({ createdAt: T0 + HOUR }), mockFeatureRow({ createdAt: T0 + 3 * HOUR })],
      });
      const used = await getFeatureUsageCount(
        db as never,
        DEFAULT_USER_ID as never,
        'cvRoast',
        'lifetime',
        T0 + 4 * HOUR,
        undefined,
        Infinity,
      );
      expect(used).toBe(1);
      expect(used).toBeLessThanOrEqual(FREE_PLAN_PER_FEATURE_LIMITS.cvRoast);
    });

    it('still counts uses made inside a pass window while a paid plan was active', async () => {
      const license = { _id: 'lic_1', startsAt: T0, endsAt: T0 + TIMED_LICENSE_DURATION_MS };
      const db = mockDb({
        timedLicenses: [license],
        timedLicenseRedemptions: [
          { _id: 'red_1', userId: DEFAULT_USER_ID, licenseId: 'lic_1', startsAt: T0, endsAt: license.endsAt },
        ],
        billingSubscriptions: [
          {
            _id: 'sub_1',
            userId: DEFAULT_USER_ID,
            planCode: 'pro_3m_150',
            status: 'active',
            createdAt: T0 - 24 * HOUR,
            updatedAt: T0 - 24 * HOUR,
            expiresAt: T0 + 30 * 60 * 1000,
          },
        ],
        cvRoasts: [mockFeatureRow({ createdAt: T0 + HOUR })],
      });
      expect(
        await getFeatureUsageCount(
          db as never,
          DEFAULT_USER_ID as never,
          'cvRoast',
          'lifetime',
          T0 + 4 * HOUR,
          undefined,
          Infinity,
        ),
      ).toBe(1);
    });

    it('ignores a subscription that never gave access (past_due) when excluding', async () => {
      const license = { _id: 'lic_1', startsAt: T0, endsAt: T0 + TIMED_LICENSE_DURATION_MS };
      const db = mockDb({
        timedLicenses: [license],
        timedLicenseRedemptions: [
          { _id: 'red_1', userId: DEFAULT_USER_ID, licenseId: 'lic_1', startsAt: T0, endsAt: license.endsAt },
        ],
        billingSubscriptions: [
          {
            _id: 'sub_1',
            userId: DEFAULT_USER_ID,
            planCode: 'pro_monthly_4900',
            status: 'past_due',
            createdAt: T0 - 24 * HOUR,
            updatedAt: T0 + 24 * HOUR,
          },
        ],
        cvRoasts: [mockFeatureRow({ createdAt: T0 + HOUR })],
      });
      expect(
        await getFeatureUsageCount(
          db as never,
          DEFAULT_USER_ID as never,
          'cvRoast',
          'lifetime',
          T0 + 4 * HOUR,
          undefined,
          Infinity,
        ),
      ).toBe(0);
    });

    it('does not count voice seconds spent inside a pass window', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      const call = (createdAt: number) =>
        t.run((ctx) =>
          ctx.db.insert('voiceInterviewSessions', {
            userId,
            status: 'ended',
            company: 'amazon',
            role: 'PM',
            interviewType: 'mixed',
            durationMinutes: 10,
            language: 'es',
            metered: true,
            reservedSeconds: 720,
            usedSeconds: 60,
            createdAt,
          }),
        );
      await call(T0 + HOUR);
      await call(T0 + 3 * HOUR);
      const after = await t.run((ctx) => resolveVoiceQuota(ctx.db, userId, T0 + 4 * HOUR));
      expect(after.window).toBe('lifetime');
      expect(after.usedSeconds).toBe(60);
    });
  });

  describe('voice', () => {
    it('never leaves more time than until the licence ends', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      const fiveMinutesBeforeEnd = T0 + TIMED_LICENSE_DURATION_MS - 5 * 60 * 1000;
      const quota = await t.run((ctx) => resolveVoiceQuota(ctx.db, userId, fiveMinutesBeforeEnd));
      expect(quota.limitSeconds).toBe(LIVE_PASS_PER_FEATURE_LIMITS.mockInterview * 60);
      expect(quota.remainingSeconds).toBe(5 * 60);

      const early = await t.run((ctx) => resolveVoiceQuota(ctx.db, userId, T0));
      expect(early.remainingSeconds).toBe(LIVE_PASS_PER_FEATURE_LIMITS.mockInterview * 60);
    });

    it('keeps unlimited as unlimited, internal ceiling included', () => {
      const base = {
        unlimited: true,
        blocked: false,
        limitMinutes: 0,
        usedSeconds: 0,
        window: 'unlimited' as const,
        windowStart: 0,
      };
      const open = computeVoiceQuota(base);
      expect(clipToAccessEnd(open, { planCode: 'live_pass', expiresAt: 60_000 }, 0).remainingSeconds).toBeNull();
      const ceiling = computeVoiceQuota({ ...base, ceilingSeconds: 54_000 });
      expect(clipToAccessEnd(ceiling, { planCode: 'live_pass', expiresAt: 60_000 }, 0)).toBe(ceiling);
    });

    it('reports interview minutes no further than the licence end', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      vi.setSystemTime(T0 + TIMED_LICENSE_DURATION_MS - 5 * 60 * 1000);
      const result = await asUser(t, userId).query(api.billing.getMyEntitlements, {});
      expect(result.planCode).toBe('live_pass');
      expect(result.remainingByFeature.mockInterview).toBe(5);
    });

    it('leaves other plans alone', () => {
      const quota = computeVoiceQuota({
        unlimited: false,
        blocked: false,
        limitMinutes: 120,
        usedSeconds: 0,
        window: 'subscription',
        windowStart: 0,
      });
      expect(clipToAccessEnd(quota, { planCode: 'pro_3m_150', expiresAt: 1000 }, 0)).toBe(quota);
    });
  });

  describe('account erasure', () => {
    it('gives the seat back to the licence', async () => {
      const { t, adminId, userId } = await seed();
      const { id, code } = await createLicense(t, adminId, 2);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await t.mutation(internal.accountData.eraseStep, {
        subject: { userId, emails: ['student@example.com'] },
        position: {
          tableIndex: ACCOUNT_TABLES.indexOf('timedLicenseRedemptions'),
          sourceIndex: 0,
          keyIndex: 0,
          cursor: null,
        },
      });
      expect(await t.run((ctx) => ctx.db.query('timedLicenseRedemptions').collect())).toHaveLength(0);
      expect(await seatsOf(t, id)).toBe(0);
    });
  });

  describe('admin users list', () => {
    it('shows a user on a running pass as live_pass', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      vi.setSystemTime(T0 + HOUR);
      const users = (await asUser(t, adminId).query(api.admin.getUsersWithCredits, { paginationOpts: FIRST_PAGE }))
        .page;
      const row = users.find((user) => user.id === userId);
      expect(row?.planCode).toBe('live_pass');
      expect(row?.credits.cvRoast.limit).toBe(LIVE_PASS_PER_FEATURE_LIMITS.cvRoast);
    });
  });

  describe('myActiveOrUpcomingLicense and list', () => {
    it('show the caller their licence and the admin the seat count', async () => {
      const { t, adminId, userId } = await seed();
      const { code } = await createLicense(t, adminId, 3);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      expect(await asUser(t, userId).query(api.timedLicenses.myActiveOrUpcomingLicense, {})).toMatchObject({
        state: 'upcoming',
        startsAt: T0,
      });
      await expect(asUser(t, userId).query(api.timedLicenses.list, {})).rejects.toThrow(/Not authorized/);
      const rows = await asUser(t, adminId).query(api.timedLicenses.list, {});
      expect(rows).toEqual([expect.objectContaining({ code, redeemed: 1, seats: 3, state: 'upcoming' })]);
    });

    it('keep the seat count per licence', async () => {
      const { t, adminId, userId, otherId } = await seed();
      const { id, code } = await createLicense(t, adminId, 3);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      await asUser(t, otherId).mutation(api.timedLicenses.redeem, { code });
      expect(await seatsOf(t, id)).toBe(2);
    });

    it('take a seat without writing the licence every holder reads', async () => {
      const { t, adminId, userId, otherId } = await seed();
      const { id, code } = await createLicense(t, adminId, 3);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      const before = await t.run((ctx) => ctx.db.get(id));
      await asUser(t, otherId).mutation(api.timedLicenses.redeem, { code });
      expect(await t.run((ctx) => ctx.db.get(id))).toEqual(before);
      expect(await seatsOf(t, id)).toBe(2);
    });

    it('carry on from the count on a licence made before seat rows', async () => {
      const { t, adminId, userId, otherId } = await seed();
      const { id, code } = await createLicense(t, adminId, 2);
      // A licence from before timedLicenseSeats: one seat counted on the doc, no seat row.
      await t.run(async (ctx) => {
        await ctx.db.patch(id, { redeemed: 1 });
        for (const row of await ctx.db.query('timedLicenseSeats').collect()) await ctx.db.delete(row._id);
      });
      expect(await seatsOf(t, id)).toBe(1);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code });
      expect(await seatsOf(t, id)).toBe(2);
      await expect(asUser(t, otherId).mutation(api.timedLicenses.redeem, { code })).rejects.toThrow(/no seats/);
    });

    it('find the running licence behind many newer redemptions', async () => {
      const { t, adminId, userId } = await seed();
      const running = await createLicense(t, adminId, 1, T0);
      await asUser(t, userId).mutation(api.timedLicenses.redeem, { code: running.code });
      for (let i = 1; i <= 25; i++) {
        const later = await createLicense(t, adminId, 1, T0 + i * 24 * HOUR);
        await asUser(t, userId).mutation(api.timedLicenses.redeem, { code: later.code });
      }
      const held = await t.run((ctx) => findUserTimedLicense(ctx.db, userId, T0 + HOUR));
      expect(held).toMatchObject({ state: 'active', license: { _id: running.id } });
    });
  });
});
