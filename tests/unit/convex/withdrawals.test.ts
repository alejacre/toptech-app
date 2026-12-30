// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { asUser, makeConvexTest, TEST_BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';

const sendMock = vi.hoisted(() => vi.fn());
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const DAY = 24 * 60 * 60 * 1000;
// 3 Nov 2026 10:00 Madrid; the withdrawal period ends at the close of 17 Nov.
const PAID_AT = Date.UTC(2026, 10, 3, 9, 0, 0);
const DEADLINE = Date.UTC(2026, 10, 17, 22, 59, 59, 999);

type PlanCode = 'pro_3m_150' | 'elite_3m_500' | 'followup_monthly_1999';

async function seed(
  t: ConvexTestHarness,
  {
    planCode = 'pro_3m_150' as PlanCode,
    gift = false,
    stripe = true,
    amountTotal = 15_000,
    paidAt = PAID_AT,
    contractVersion = undefined as 'tools-2026-11' | undefined,
  } = {},
) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'ana@example.com', name: 'Ana' });
    const adminId = await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true });
    const sessionId = `cs_${planCode}`;
    const subscriptionId = await ctx.db.insert('billingSubscriptions', {
      userId,
      planCode,
      status: 'active',
      ...(stripe && { stripeCheckoutSessionId: sessionId }),
      ...(planCode === 'followup_monthly_1999' && stripe && { stripeSubscriptionId: 'sub_followup' }),
      ...(planCode === 'followup_monthly_1999'
        ? { currentPeriodStart: paidAt, currentPeriodEnd: paidAt + 30 * DAY }
        : { expiresAt: paidAt + 90 * DAY }),
      createdAt: paidAt,
      updatedAt: paidAt,
    });
    if (stripe) {
      await ctx.db.insert('purchaseConfirmations', {
        stripeCheckoutSessionId: sessionId,
        userId,
        planCode,
        locale: 'en',
        amountTotal,
        currency: 'eur',
        immediateStartRequested: true,
        paidAt,
        ...(contractVersion && { contractVersion }),
        createdAt: paidAt,
        emailStatus: 'sent',
        attempts: 1,
      });
    }
    if (gift) {
      await ctx.db.insert('voucherRedemptions', {
        userId,
        planCode,
        stripeEventId: 'evt_voucher',
        stripeCheckoutSessionId: sessionId,
        amountDiscount: 15_000,
        status: 'confirmed',
        redeemedAt: paidAt,
      });
    }
    return { userId, adminId, subscriptionId };
  });
}

async function requests(t: ConvexTestHarness) {
  return t.run((ctx) => ctx.db.query('withdrawalRequests').collect());
}

async function scheduledNames(t: ConvexTestHarness) {
  return t.run(async (ctx) => (await ctx.db.system.query('_scheduled_functions').collect()).map((job) => job.name));
}

describe('withdrawals (in-app right of withdrawal)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(PAID_AT + 2 * DAY);
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: 'email_1' }, error: null });
    process.env.RESEND_API_KEY = 're_test';
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = TEST_BRIDGE_SECRET;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.RESEND_API_KEY;
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    delete process.env.WITHDRAWAL_NOTIFY_TO;
  });

  describe('getMine', () => {
    it('is null for a visitor', async () => {
      const t = makeConvexTest();
      await seed(t);
      expect(await t.query(api.withdrawals.getMine, {})).toBeNull();
    });

    it('offers the button with its deadline for a paid Pro plan inside the 14 days', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toEqual({
        subscriptionId,
        planCode: 'pro_3m_150',
        deadline: DEADLINE,
        sessionsHeld: 0,
        request: null,
      });
    });

    it('counts the sessions held under an old purchase that included coaching, capped at what it included', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t, { planCode: 'elite_3m_500', amountTotal: 50_000 });
      await t.run(async (ctx) => {
        for (const status of ['done', 'done', 'done', 'done', 'requested'] as const) {
          await ctx.db.insert('coachingSessionRequests', {
            userId,
            planCode: 'elite_3m_500',
            durationMinutes: 60,
            subscriptionId,
            status,
            requestedAt: PAID_AT + DAY,
          });
        }
      });
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toMatchObject({ sessionsHeld: 3 });
    });

    it('counts no held session for a tools-only purchase (new checkout), even with old session rows', async () => {
      const paidAt = Date.UTC(2026, 11, 1, 9);
      vi.setSystemTime(paidAt + 2 * DAY);
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t, {
        paidAt,
        amountTotal: 9_900,
        contractVersion: 'tools-2026-11',
      });
      await t.run((ctx) =>
        ctx.db.insert('coachingSessionRequests', {
          userId,
          planCode: 'pro_3m_150',
          durationMinutes: 60,
          subscriptionId,
          status: 'done',
          requestedAt: paidAt + DAY,
        }),
      );
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toMatchObject({ sessionsHeld: 0 });
      const view = await asUser(t, adminId).query(api.withdrawals.adminListForUser, { userId });
      expect(view.quotes[0]).toMatchObject({ includedSessions: 0, sessionsHeld: 0, suggestedCents: 9_900 });
    });

    it('keeps the old rule for an old-contract purchase paid after the deploy (no version)', async () => {
      const paidAt = Date.UTC(2026, 11, 1, 9);
      vi.setSystemTime(paidAt + 2 * DAY);
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t, { paidAt });
      await t.run((ctx) =>
        ctx.db.insert('coachingSessionRequests', {
          userId,
          planCode: 'pro_3m_150',
          durationMinutes: 60,
          subscriptionId,
          status: 'done',
          requestedAt: paidAt + DAY,
        }),
      );
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toMatchObject({ sessionsHeld: 1 });
      const view = await asUser(t, adminId).query(api.withdrawals.adminListForUser, { userId });
      expect(view.quotes[0]).toMatchObject({ includedSessions: 1, sessionsHeld: 1, suggestedCents: 3_000 });
    });

    it('counts held sessions as of the notice, like the admin quote', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t, { planCode: 'elite_3m_500', amountTotal: 50_000 });
      await t.run(async (ctx) => {
        for (const day of [1, 5]) {
          await ctx.db.insert('coachingSessionRequests', {
            userId,
            planCode: 'elite_3m_500',
            durationMinutes: 60,
            subscriptionId,
            status: 'done',
            requestedAt: PAID_AT + day * DAY,
            completedAt: PAID_AT + day * DAY,
          });
        }
      });
      vi.setSystemTime(PAID_AT + 3 * DAY);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      vi.setSystemTime(PAID_AT + 6 * DAY);
      const mine = await asUser(t, userId).query(api.withdrawals.getMine, {});
      const view = await asUser(t, adminId).query(api.withdrawals.adminListForUser, { userId });
      // Notice on day 3: only the day-1 session counts, in both views.
      expect(mine).toMatchObject({ sessionsHeld: 1 });
      expect(view.quotes[0]).toMatchObject({ sessionsHeld: 1 });
    });

    it('counts no held session for a plan that includes none (Follow-up)', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t, { planCode: 'followup_monthly_1999' });
      await t.run((ctx) =>
        ctx.db.insert('coachingSessionRequests', {
          userId,
          planCode: 'followup_monthly_1999',
          durationMinutes: 60,
          subscriptionId,
          status: 'done',
          requestedAt: PAID_AT + DAY,
        }),
      );
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toMatchObject({ sessionsHeld: 0 });
    });

    it('offers it for Elite and Follow-up too', async () => {
      for (const planCode of ['elite_3m_500', 'followup_monthly_1999'] as const) {
        const t = makeConvexTest();
        const { userId } = await seed(t, { planCode });
        expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toMatchObject({ planCode });
      }
    });

    it('is null once the 14 days are over', async () => {
      const t = makeConvexTest();
      const { userId } = await seed(t);
      vi.setSystemTime(DEADLINE + 1);
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toBeNull();
    });

    it('is null for a gift plan or one provisioned by an admin (nothing was paid)', async () => {
      const gift = makeConvexTest();
      const a = await seed(gift, { gift: true });
      expect(await asUser(gift, a.userId).query(api.withdrawals.getMine, {})).toBeNull();

      const manual = makeConvexTest();
      const b = await seed(manual, { stripe: false });
      expect(await asUser(manual, b.userId).query(api.withdrawals.getMine, {})).toBeNull();
    });
  });

  describe('requestWithdrawal', () => {
    it('records the request, schedules the acknowledgement and tells the admin', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);

      const result = await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });

      expect(result).toEqual({
        requestedAt: PAID_AT + 2 * DAY,
        alreadyRequested: false,
        stopRenewal: null,
        renewalStopFailed: false,
      });
      const [row] = await requests(t);
      expect(row).toMatchObject({
        userId,
        billingSubscriptionId: subscriptionId,
        planCode: 'pro_3m_150',
        requestedAt: PAID_AT + 2 * DAY,
        status: 'received',
        source: 'in_app',
        locale: 'en',
      });
      expect(await scheduledNames(t)).toEqual(
        expect.arrayContaining(['withdrawalEmails:sendAck', 'withdrawalEmails:notifyAdmin']),
      );
      expect(await asUser(t, userId).query(api.withdrawals.getMine, {})).toMatchObject({
        request: { status: 'received', requestedAt: PAID_AT + 2 * DAY },
      });
    });

    it('is idempotent per subscription: a second click keeps the first request', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      const user = asUser(t, userId);
      await user.mutation(api.withdrawals.requestWithdrawal, { subscriptionId, bridgeSecret: TEST_BRIDGE_SECRET });
      vi.setSystemTime(PAID_AT + 3 * DAY);

      const again = await user.mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });

      expect(again).toEqual({
        requestedAt: PAID_AT + 2 * DAY,
        alreadyRequested: true,
        stopRenewal: null,
        renewalStopFailed: false,
      });
      expect(await requests(t)).toHaveLength(1);
      expect((await scheduledNames(t)).filter((name) => name === 'withdrawalEmails:sendAck')).toHaveLength(1);
    });

    it("refuses a visitor and someone else's plan", async () => {
      const t = makeConvexTest();
      const { subscriptionId } = await seed(t);
      const other = await t.run((ctx) => ctx.db.insert('users', { email: 'eve@example.com' }));

      await expect(
        t.mutation(api.withdrawals.requestWithdrawal, { subscriptionId, bridgeSecret: TEST_BRIDGE_SECRET }),
      ).rejects.toThrow();
      await expect(
        asUser(t, other).mutation(api.withdrawals.requestWithdrawal, {
          subscriptionId,
          bridgeSecret: TEST_BRIDGE_SECRET,
        }),
      ).rejects.toThrow(/WITHDRAWAL_NOT_ALLOWED/);
      expect(await requests(t)).toHaveLength(0);
    });

    it('refuses after the 14 days and for a gift', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      vi.setSystemTime(DEADLINE + 1);
      await expect(
        asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
          subscriptionId,
          bridgeSecret: TEST_BRIDGE_SECRET,
        }),
      ).rejects.toThrow(/WITHDRAWAL_PERIOD_OVER/);

      const gift = makeConvexTest();
      const g = await seed(gift, { gift: true });
      await expect(
        asUser(gift, g.userId).mutation(api.withdrawals.requestWithdrawal, {
          subscriptionId: g.subscriptionId,
          bridgeSecret: TEST_BRIDGE_SECRET,
        }),
      ).rejects.toThrow(/WITHDRAWAL_NOT_ALLOWED/);
    });
  });

  describe('emails', () => {
    it('sends the acknowledgement to the account with Reply-To the withdrawal address, once', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const [row] = await requests(t);

      await t.action(internal.withdrawalEmails.sendAck, { requestId: row._id });

      expect(sendMock).toHaveBeenCalledOnce();
      const [message, options] = sendMock.mock.calls[0];
      expect(message).toMatchObject({
        to: 'ana@example.com',
        replyTo: 'admin@toptech.es',
        subject: 'We have received your withdrawal: Pro Plan',
      });
      expect(options).toEqual({ idempotencyKey: `withdrawal-ack:${row._id}` });
      const [after] = await requests(t);
      expect(after).toMatchObject({ ackStatus: 'sent', ackProviderId: 'email_1' });

      await t.action(internal.withdrawalEmails.sendAck, { requestId: row._id });
      expect(sendMock).toHaveBeenCalledOnce();
    });

    it('states the old 120 € per held session rule in the acknowledgement of an old purchase with sessions', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      await t.run((ctx) =>
        ctx.db.insert('coachingSessionRequests', {
          userId,
          planCode: 'pro_3m_150',
          durationMinutes: 60,
          subscriptionId,
          status: 'done',
          requestedAt: PAID_AT + DAY,
        }),
      );
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const [row] = await requests(t);

      await t.action(internal.withdrawalEmails.sendAck, { requestId: row._id });

      const [message] = sendMock.mock.calls[0];
      expect(message.text).toContain('we refund the amount minus €120 for each session held');
      expect(message.text).not.toContain('We refund everything you paid.');
    });

    it('promises everything back in the acknowledgement when no session was held', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const [row] = await requests(t);

      await t.action(internal.withdrawalEmails.sendAck, { requestId: row._id });

      const [message] = sendMock.mock.calls[0];
      expect(message.text).toContain('We refund everything you paid.');
      expect(message.text).not.toMatch(/120|session/);
    });

    it('retries a transient failure later', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const [row] = await requests(t);
      sendMock.mockResolvedValue({ data: null, error: { statusCode: 500, message: 'boom', name: 'internal' } });

      await t.action(internal.withdrawalEmails.sendAck, { requestId: row._id });

      const [after] = await requests(t);
      expect(after).toMatchObject({ ackStatus: 'scheduled', ackAttempts: 1 });
    });

    it('tells the admin only where a recipient is configured', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const [row] = await requests(t);

      expect(await t.action(internal.withdrawalEmails.notifyAdmin, { requestId: row._id })).toEqual({ sent: 0 });
      expect(sendMock).not.toHaveBeenCalled();

      process.env.WITHDRAWAL_NOTIFY_TO = 'ops@example.com';
      expect(await t.action(internal.withdrawalEmails.notifyAdmin, { requestId: row._id })).toEqual({ sent: 1 });
      expect(sendMock.mock.calls[0][0]).toMatchObject({
        to: 'ops@example.com',
        subject: 'Desistimiento recibido: Plan Pro',
      });
    });
  });

  describe('admin', () => {
    it('lists the requests and a pro-rata suggestion with the sessions held', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t, { planCode: 'elite_3m_500', amountTotal: 50_000 });
      await t.run(async (ctx) => {
        await ctx.db.insert('coachingSessionRequests', {
          userId,
          planCode: 'elite_3m_500',
          durationMinutes: 60,
          subscriptionId,
          status: 'done',
          requestedAt: PAID_AT + DAY,
        });
      });
      vi.setSystemTime(PAID_AT + 9 * DAY);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      vi.setSystemTime(PAID_AT + 12 * DAY);

      const view = await asUser(t, adminId).query(api.withdrawals.adminListForUser, { userId });

      expect(view.requests).toEqual([
        expect.objectContaining({ billingSubscriptionId: subscriptionId, status: 'received', source: 'in_app' }),
      ]);
      expect(view.quotes).toEqual([
        expect.objectContaining({
          subscriptionId,
          pricePaidCents: 50_000,
          // 120 € off the session held; no deduction for days.
          suggestedCents: 38_000,
          sessionsHeld: 1,
          includedSessions: 3,
          sessionDates: [PAID_AT + DAY],
          noticeAt: PAID_AT + 9 * DAY,
          refundBy: PAID_AT + 23 * DAY,
          refundable: true,
        }),
      ]);
      await expect(asUser(t, userId).query(api.withdrawals.adminListForUser, { userId })).rejects.toThrow();
    });

    it('counts pending withdrawals in the Usuarios badge', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      expect(await asUser(t, adminId).query(api.admin.navBadges, {})).toMatchObject({ users: 1 });
    });

    it('refunds after the 14 days from purchase when the notice came in time, and marks it refunded', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      vi.setSystemTime(PAID_AT + 10 * DAY);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      // Click on day 20: past the 14 days from purchase, inside 14 days from the notice.
      vi.setSystemTime(PAID_AT + 20 * DAY);
      const admin = asUser(t, adminId);

      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId })).resolves.toMatchObject({
        stripeCheckoutSessionId: 'cs_pro_3m_150',
      });
      await admin.mutation(api.admin.adminCancelWithRefund, {
        subscriptionId,
        refundAmountCents: 13_333,
        refundId: 're_partial',
      });

      const sub = await t.run((ctx) => ctx.db.get(subscriptionId));
      expect(sub?.status).toBe('canceled');
      const [row] = await requests(t);
      expect(row).toMatchObject({
        status: 'refunded',
        refundAmountCents: 13_333,
        refundId: 're_partial',
        resolvedBy: adminId,
        resolvedAt: PAID_AT + 20 * DAY,
      });
      expect(await admin.query(api.admin.navBadges, {})).toMatchObject({ users: 0 });
    });

    it('records an email withdrawal from the notice date the admin enters', async () => {
      const t = makeConvexTest();
      const { adminId, subscriptionId } = await seed(t);
      vi.setSystemTime(PAID_AT + 18 * DAY);
      const admin = asUser(t, adminId);
      const noticeAt = PAID_AT + 13 * DAY;

      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId })).rejects.toThrow(/14-day/);
      await admin.query(api.admin.getRefundTarget, { subscriptionId, noticeAt });
      await admin.mutation(api.admin.adminCancelWithRefund, { subscriptionId, noticeAt, refundAmountCents: 0 });

      const [row] = await requests(t);
      expect(row).toMatchObject({ source: 'email', requestedAt: noticeAt, status: 'refunded', refundAmountCents: 0 });
    });

    it('refuses a notice after the withdrawal period, in the future, or a refund past 14 days from the notice', async () => {
      const t = makeConvexTest();
      const { adminId, subscriptionId } = await seed(t);
      const admin = asUser(t, adminId);
      vi.setSystemTime(PAID_AT + 16 * DAY);

      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId, noticeAt: DEADLINE + 1 })).rejects.toThrow(
        /14-day/,
      );
      await expect(
        admin.query(api.admin.getRefundTarget, { subscriptionId, noticeAt: PAID_AT + 18 * DAY }),
      ).rejects.toThrow(/future/);
      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId, noticeAt: PAID_AT - DAY })).rejects.toThrow(
        /before the purchase/,
      );

      vi.setSystemTime(PAID_AT + 28 * DAY);
      await expect(
        admin.query(api.admin.getRefundTarget, { subscriptionId, noticeAt: PAID_AT + 13 * DAY }),
      ).rejects.toThrow(/Refund window expired/);
    });

    it('refunds a purchase once: a second refund is refused before Stripe is called', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const admin = asUser(t, adminId);
      await admin.mutation(api.admin.adminCancelWithRefund, { subscriptionId, refundAmountCents: 3_000 });

      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId })).rejects.toThrow(/already refunded/);
      await expect(
        admin.mutation(api.admin.adminCancelWithRefund, { subscriptionId, refundAmountCents: 3_000 }),
      ).rejects.toThrow(/already refunded/);
      const [row] = await requests(t);
      expect(row.refundAmountCents).toBe(3_000);
    });

    it('keeps an email withdrawal refundable after the 14 days and clamps a notice "today" to the server clock', async () => {
      const t = makeConvexTest();
      const { adminId, subscriptionId } = await seed(t);
      vi.setSystemTime(DEADLINE + 5 * DAY);
      const admin = asUser(t, adminId);

      const view = await admin.query(api.withdrawals.adminListForUser, {
        userId: (await t.run((ctx) => ctx.db.get(subscriptionId)))!.userId,
      });
      expect(view.quotes[0]).toMatchObject({ noticeAt: null, refundable: true });

      // A notice dated at the end of the deadline day is fine; a browser clock a few hours ahead reads as now.
      vi.setSystemTime(PAID_AT + 3 * DAY);
      await admin.mutation(api.admin.adminCancelWithRefund, {
        subscriptionId,
        noticeAt: PAID_AT + 3 * DAY + 5 * 60 * 60 * 1000,
      });
      const [row] = await requests(t);
      expect(row).toMatchObject({ source: 'email', requestedAt: PAID_AT + 3 * DAY });
    });

    it('ignores a rejected request: the buyer can ask again and the admin refunds the new one', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      const user = asUser(t, userId);
      await user.mutation(api.withdrawals.requestWithdrawal, { subscriptionId, bridgeSecret: TEST_BRIDGE_SECRET });
      const [first] = await requests(t);
      await asUser(t, adminId).mutation(api.withdrawals.adminReject, { requestId: first._id, note: 'Wrong plan' });
      expect(await user.query(api.withdrawals.getMine, {})).toMatchObject({ request: null });

      vi.setSystemTime(PAID_AT + 3 * DAY);
      const again = await user.mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      expect(again).toMatchObject({ alreadyRequested: false, requestedAt: PAID_AT + 3 * DAY });

      await asUser(t, adminId).mutation(api.admin.adminCancelWithRefund, { subscriptionId });
      const rows = await requests(t);
      expect(rows.map((row) => row.status).sort()).toEqual(['refunded', 'rejected']);
      expect(rows.find((row) => row.status === 'refunded')?.requestedAt).toBe(PAID_AT + 3 * DAY);
    });

    it('refuses a request from outside the app (no bridge secret)', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t);
      await expect(
        asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, { subscriptionId, bridgeSecret: 'wrong' }),
      ).rejects.toThrow();
    });

    it('flags a renewal Stripe could not stop, for the admin, on the caller own request only', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t, {
        planCode: 'followup_monthly_1999',
        amountTotal: 1_999,
      });
      const user = asUser(t, userId);
      await user.mutation(api.withdrawals.requestWithdrawal, { subscriptionId, bridgeSecret: TEST_BRIDGE_SECRET });
      const other = await t.run((ctx) => ctx.db.insert('users', { email: 'eve@example.com' }));

      await expect(
        asUser(t, other).mutation(api.withdrawals.setRenewalStopFailed, {
          subscriptionId,
          failed: true,
          bridgeSecret: TEST_BRIDGE_SECRET,
        }),
      ).rejects.toThrow();
      await expect(
        user.mutation(api.withdrawals.setRenewalStopFailed, { subscriptionId, failed: true, bridgeSecret: 'wrong' }),
      ).rejects.toThrow();
      await user.mutation(api.withdrawals.setRenewalStopFailed, {
        subscriptionId,
        failed: true,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });

      const view = await asUser(t, adminId).query(api.withdrawals.adminListForUser, { userId });
      expect(view.requests[0]).toMatchObject({ status: 'received', renewalStopFailed: true });
      // A later click tells the route the flag is set; once Stripe accepts, it is cleared.
      await expect(
        user.mutation(api.withdrawals.requestWithdrawal, { subscriptionId, bridgeSecret: TEST_BRIDGE_SECRET }),
      ).resolves.toMatchObject({ alreadyRequested: true, stopRenewal: 'sub_followup', renewalStopFailed: true });
      await user.mutation(api.withdrawals.setRenewalStopFailed, {
        subscriptionId,
        failed: false,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const after = await asUser(t, adminId).query(api.withdrawals.adminListForUser, { userId });
      expect(after.requests[0]).toMatchObject({ renewalStopFailed: false });
    });

    it('hands the route the Follow-up subscription whose renewal it must stop', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t, { planCode: 'followup_monthly_1999', amountTotal: 1_999 });
      const result = await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      expect(result).toMatchObject({ stopRenewal: 'sub_followup' });
    });

    it('marks a pending withdrawal refunded when Stripe reports a refund, and ends the plan even if partial', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      vi.setSystemTime(PAID_AT + 4 * DAY);

      const result = await t.mutation(api.withdrawals.recordStripeRefund, {
        bridgeSecret: TEST_BRIDGE_SECRET,
        stripeCheckoutSessionId: 'cs_pro_3m_150',
        amountRefundedCents: 3_000,
        refundId: 're_dash',
      });

      expect(result).toEqual({ marked: true, endPlan: true, stripeSubscriptionId: null });
      const [row] = await requests(t);
      expect(row).toMatchObject({
        status: 'refunded',
        refundAmountCents: 3_000,
        refundId: 're_dash',
        refundSource: 'stripe',
        resolvedAt: PAID_AT + 4 * DAY,
      });
      expect((await t.run((ctx) => ctx.db.get(subscriptionId)))?.status).toBe('canceled');
      expect(await asUser(t, adminId).query(api.admin.navBadges, {})).toMatchObject({ users: 0 });
    });

    it('lets an admin refund already in flight finish after the webhook marked it', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      await t.mutation(api.withdrawals.recordStripeRefund, {
        bridgeSecret: TEST_BRIDGE_SECRET,
        stripeCheckoutSessionId: 'cs_pro_3m_150',
        amountRefundedCents: 15_000,
      });
      const admin = asUser(t, adminId);

      // Step 1 already passed before the webhook; step 2 records the admin's refund.
      await admin.mutation(api.admin.adminCancelWithRefund, {
        subscriptionId,
        refundAmountCents: 15_000,
        refundId: 're_admin',
      });
      const [row] = await requests(t);
      expect(row).toMatchObject({ status: 'refunded', refundId: 're_admin', refundSource: 'admin' });
      // An admin refunded by the admin flow is final: a new click is refused.
      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId })).rejects.toThrow(/already refunded/);
    });

    it('lets the admin finish (and note) a refund the webhook already recorded, reusing the Stripe refund', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      await t.mutation(api.withdrawals.recordStripeRefund, {
        bridgeSecret: TEST_BRIDGE_SECRET,
        stripeCheckoutSessionId: 'cs_pro_3m_150',
        amountRefundedCents: 3_000,
        refundId: 're_dash',
      });
      const admin = asUser(t, adminId);

      await expect(admin.query(api.admin.getRefundTarget, { subscriptionId })).resolves.toMatchObject({
        stripeRefund: { refundId: 're_dash', amountCents: 3_000 },
      });
      await admin.mutation(api.admin.adminCancelWithRefund, {
        subscriptionId,
        refundAmountCents: 3_000,
        refundId: 're_dash',
        note: 'Refunded in the Dashboard',
      });
      const [row] = await requests(t);
      expect(row).toMatchObject({ refundSource: 'admin', refundId: 're_dash', note: 'Refunded in the Dashboard' });
    });

    it('leaves purchases without a pending withdrawal alone, and needs the bridge secret', async () => {
      const t = makeConvexTest();
      const { subscriptionId } = await seed(t);
      await expect(
        t.mutation(api.withdrawals.recordStripeRefund, {
          bridgeSecret: TEST_BRIDGE_SECRET,
          stripeCheckoutSessionId: 'cs_pro_3m_150',
          amountRefundedCents: 3_000,
        }),
      ).resolves.toEqual({ marked: false, endPlan: false, stripeSubscriptionId: null });
      expect((await t.run((ctx) => ctx.db.get(subscriptionId)))?.status).toBe('active');
      await expect(
        t.mutation(api.withdrawals.recordStripeRefund, {
          bridgeSecret: 'wrong',
          stripeCheckoutSessionId: 'cs_pro_3m_150',
          amountRefundedCents: 3_000,
        }),
      ).rejects.toThrow();
    });

    it('finds a Follow-up purchase by its Stripe subscription', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seed(t, { planCode: 'followup_monthly_1999', amountTotal: 1_999 });
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      await expect(
        t.mutation(api.withdrawals.recordStripeRefund, {
          bridgeSecret: TEST_BRIDGE_SECRET,
          stripeSubscriptionId: 'sub_followup',
          amountRefundedCents: 1_999,
        }),
      ).resolves.toEqual({ marked: true, endPlan: true, stripeSubscriptionId: 'sub_followup' });
      // Stripe retries the event: still told to end the plan, so Follow-up is always canceled.
      await expect(
        t.mutation(api.withdrawals.recordStripeRefund, {
          bridgeSecret: TEST_BRIDGE_SECRET,
          stripeSubscriptionId: 'sub_followup',
          amountRefundedCents: 1_999,
        }),
      ).resolves.toEqual({ marked: false, endPlan: true, stripeSubscriptionId: 'sub_followup' });
    });

    it('rejects a pending request with a note', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seed(t);
      await asUser(t, userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      const [row] = await requests(t);

      await expect(
        asUser(t, userId).mutation(api.withdrawals.adminReject, { requestId: row._id as Id<'withdrawalRequests'> }),
      ).rejects.toThrow();
      await asUser(t, adminId).mutation(api.withdrawals.adminReject, { requestId: row._id, note: 'Duplicate' });

      const [after] = await requests(t);
      expect(after).toMatchObject({ status: 'rejected', note: 'Duplicate', resolvedBy: adminId });
    });
  });

  describe('a refund while a chargeback pauses the plan', () => {
    function disputeEvent(id: string, disputeAction: 'pause' | 'restore') {
      return {
        bridgeSecret: TEST_BRIDGE_SECRET,
        stripeEventId: id,
        type: disputeAction === 'pause' ? 'charge.dispute.created' : 'charge.dispute.closed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_ana',
        stripeCheckoutSessionId: 'cs_pro_3m_150',
        stripeDisputeId: 'dp_ana',
        disputeAction,
      };
    }

    async function seedDisputed(t: ConvexTestHarness) {
      const ids = await seed(t);
      await t.run(async (ctx) => {
        await ctx.db.insert('stripeCustomers', {
          userId: ids.userId,
          stripeCustomerId: 'cus_ana',
          email: 'ana@example.com',
          createdAt: PAID_AT,
          updatedAt: PAID_AT,
        });
        await ctx.db.patch(ids.subscriptionId, { stripeCustomerId: 'cus_ana' });
      });
      await asUser(t, ids.userId).mutation(api.withdrawals.requestWithdrawal, {
        subscriptionId: ids.subscriptionId,
        bridgeSecret: TEST_BRIDGE_SECRET,
      });
      vi.setSystemTime(PAID_AT + 3 * DAY);
      await t.mutation(api.billing.processStripeWebhook, disputeEvent('evt_dp_open', 'pause'));
      const paused = await t.run((ctx) => ctx.db.get(ids.subscriptionId));
      expect(paused).toMatchObject({ status: 'canceled', disputeHold: { status: 'active' } });
      vi.setSystemTime(PAID_AT + 4 * DAY);
      return ids;
    }

    async function expectEndedForGood(
      t: ConvexTestHarness,
      userId: Id<'users'>,
      subscriptionId: Id<'billingSubscriptions'>,
    ) {
      vi.setSystemTime(PAID_AT + 6 * DAY);
      await t.mutation(api.billing.processStripeWebhook, disputeEvent('evt_dp_won', 'restore'));
      const sub = await t.run((ctx) => ctx.db.get(subscriptionId));
      expect(sub?.status).toBe('canceled');
      expect(sub?.disputeHold).toBeUndefined();
      expect((await asUser(t, userId).query(api.billing.getMyEntitlements, {})).planCode).toBe('free');
    }

    it('after a partial Stripe refund of the withdrawal, a won dispute does not give the plan back', async () => {
      const t = makeConvexTest();
      const { userId, subscriptionId } = await seedDisputed(t);
      await t.mutation(api.withdrawals.recordStripeRefund, {
        bridgeSecret: TEST_BRIDGE_SECRET,
        stripeCheckoutSessionId: 'cs_pro_3m_150',
        amountRefundedCents: 3_000,
        refundId: 're_partial',
      });
      await expectEndedForGood(t, userId, subscriptionId);
    });

    it('after the admin cancel with refund, a won dispute does not give the plan back', async () => {
      const t = makeConvexTest();
      const { userId, adminId, subscriptionId } = await seedDisputed(t);
      await asUser(t, adminId).mutation(api.admin.adminCancelWithRefund, {
        subscriptionId,
        refundAmountCents: 3_000,
        refundId: 're_partial',
      });
      await expectEndedForGood(t, userId, subscriptionId);
    });
  });
});
