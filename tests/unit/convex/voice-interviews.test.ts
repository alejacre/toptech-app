// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  chargedSeconds,
  computeVoiceQuota,
  plannedSecondsFor,
  reservationSeconds,
  settledSeconds,
  voiceWindowStart,
} from '../../../convex/lib/voiceQuota';
import { normalizeTranscript } from '../../../convex/lib/voiceInterviewValidators';
import { makeConvexTest } from '../_convex-test-setup';

const BRIDGE_SECRET = 'voice-test-bridge';
const DAY_MS = 24 * 60 * 60 * 1000;

type T = ReturnType<typeof makeConvexTest>;

const reserveArgs = {
  bridgeSecret: BRIDGE_SECRET,
  company: 'amazon',
  role: 'Product Manager',
  interviewType: 'mixed' as const,
  durationMinutes: 15 as const,
  language: 'es' as const,
};

async function seedUser(t: T, fields: { isAdmin?: boolean; email?: string } = {}): Promise<Id<'users'>> {
  return await t.run((ctx) => ctx.db.insert('users', { email: fields.email ?? 'voice@test.com', ...fields }));
}

async function grantPlan(t: T, userId: Id<'users'>, planCode: 'pro_3m_150' | 'elite_3m_500' | 'pro_monthly_4900') {
  const now = Date.now();
  await t.run((ctx) =>
    ctx.db.insert('billingSubscriptions', {
      userId,
      planCode,
      status: 'active',
      ...(planCode !== 'pro_monthly_4900' && { expiresAt: now + 80 * DAY_MS }),
      createdAt: now,
      updatedAt: now,
    }),
  );
}

/** Reserve + attach, the way the session route does, then the browser's first heartbeat once the call is up. */
async function startCall(t: T, userId: Id<'users'>, callId = 'rtc_test_call_123456') {
  const asUser = t.withIdentity({ subject: userId });
  const reservation = await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
  await asUser.mutation(api.voiceInterviews.attachCall, {
    bridgeSecret: BRIDGE_SECRET,
    sessionId: reservation.sessionId,
    callId,
  });
  await asUser.mutation(api.voiceInterviews.heartbeat, { sessionId: reservation.sessionId });
  return { asUser, ...reservation };
}

/** Run what the mutations scheduled with `runAfter(0)` (fake timers hold them back). */
async function flush(t: T): Promise<void> {
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  await t.finishInProgressScheduledFunctions();
}

function hangupCalls(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith('/hangup'));
}

describe('voice quota math', () => {
  it('reserves the planned length plus grace, capped by what is left', () => {
    expect(reservationSeconds(null, 15)).toBe(15 * 60 + 120);
    expect(reservationSeconds(3600, 20)).toBe(20 * 60 + 120);
    expect(reservationSeconds(300, 15)).toBe(300);
    // Too little left to be worth a call.
    expect(reservationSeconds(80, 10)).toBe(0);
  });

  it('tells the interviewer to close a minute before the hang-up', () => {
    expect(plannedSecondsFor(15 * 60 + 120, 15)).toBe(15 * 60);
    expect(plannedSecondsFor(300, 15)).toBe(240);
    expect(plannedSecondsFor(90, 10)).toBe(30);
  });

  it('counts an open call by its reservation and a settled one by its use', () => {
    const now = 1_000_000;
    expect(chargedSeconds({ status: 'live', reservedSeconds: 600, createdAt: now }, now)).toBe(600);
    expect(chargedSeconds({ status: 'ended', reservedSeconds: 600, usedSeconds: 42, createdAt: now }, now)).toBe(42);
    expect(chargedSeconds({ status: 'failed', reservedSeconds: 600, createdAt: now }, now)).toBe(0);
    // A reservation that never went live stops counting after its TTL.
    expect(chargedSeconds({ status: 'reserved', reservedSeconds: 600, createdAt: now }, now + 1000)).toBe(600);
    expect(chargedSeconds({ status: 'reserved', reservedSeconds: 600, createdAt: now }, now + 3 * 60_000)).toBe(0);
  });

  it('settles by the server clock and never above the reservation', () => {
    const session = { startedAt: 10_000, createdAt: 9_000, reservedSeconds: 120 };
    expect(settledSeconds(session, 10_000 + 61_200)).toBe(62);
    expect(settledSeconds(session, 10_000 + 600_000)).toBe(120);
  });

  it('derives the window from the plan', () => {
    const now = new Date(2026, 9, 18).getTime();
    expect(voiceWindowStart({ usageWindow: 'lifetime' }, now)).toBe(0);
    expect(voiceWindowStart({ usageWindow: 'monthly' }, now)).toBe(new Date(2026, 9, 1).getTime());
    expect(voiceWindowStart({ usageWindow: 'subscription', subscriptionStartAt: 123 }, now)).toBe(123);
  });

  it('is unlimited for admins and zero when blocked', () => {
    const base = { limitMinutes: 60, usedSeconds: 100, window: 'subscription' as const, windowStart: 0 };
    expect(computeVoiceQuota({ ...base, unlimited: true, blocked: false }).remainingSeconds).toBeNull();
    expect(computeVoiceQuota({ ...base, unlimited: false, blocked: true }).remainingSeconds).toBe(0);
    expect(computeVoiceQuota({ ...base, unlimited: false, blocked: false }).remainingSeconds).toBe(3500);
  });

  it('bounds the stored transcript', () => {
    const turns = normalizeTranscript([
      { speaker: 'interviewer', text: '  Hola  ' },
      { speaker: 'candidate', text: '   ' },
      { speaker: 'candidate', text: 'x'.repeat(5000), typed: true },
    ]);
    expect(turns).toEqual([
      { speaker: 'interviewer', text: 'Hola' },
      { speaker: 'candidate', text: 'x'.repeat(4000), typed: true },
    ]);
  });
});

describe('voiceInterviews lifecycle', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    process.env.OPENAI_API_KEY = 'test-key';
    fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('gives a free user 3 lifetime trial minutes', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });

    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      unlimited: false,
      limitSeconds: 180,
      remainingSeconds: 180,
      window: 'lifetime',
      trial: true,
    });
    const reservation = await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
    expect(reservation).toMatchObject({ reservedSeconds: 180, plannedSeconds: 120 });
    // The open reservation already counts.
    expect((await asUser.query(api.voiceInterviews.getMyQuota, {}))?.remainingSeconds).toBe(0);
  });

  it('applies the plan minutes: Pro 120, Elite 300, legacy monthly 20', async () => {
    const t = makeConvexTest();
    for (const [planCode, minutes] of [
      ['pro_3m_150', 120],
      ['elite_3m_500', 300],
      ['pro_monthly_4900', 20],
    ] as const) {
      const userId = await seedUser(t, { email: `${planCode}@test.com` });
      await grantPlan(t, userId, planCode);
      const quota = await t.withIdentity({ subject: userId }).query(api.voiceInterviews.getMyQuota, {});
      expect(quota?.limitSeconds, planCode).toBe(minutes * 60);
    }
  });

  it('shows admins as unlimited, bounded only by the internal ceiling', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, { isAdmin: true });
    const { asUser, sessionId, reservedSeconds } = await startCall(t, userId);
    expect(reservedSeconds).toBe(15 * 60 + 120);
    // 3x the Elite 300 minutes, minus the open call's reservation.
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      unlimited: true,
      limitSeconds: null,
      remainingSeconds: 900 * 60 - reservedSeconds,
    });
    const session = await t.run((ctx) => ctx.db.get(sessionId));
    expect(session?.metered).toBe(false);
  });

  it('only accepts reservations from the server bridge', async () => {
    const t = makeConvexTest();
    const asUser = t.withIdentity({ subject: await seedUser(t) });
    await expect(
      asUser.mutation(api.voiceInterviews.reserve, { ...reserveArgs, bridgeSecret: 'wrong' }),
    ).rejects.toThrow();
  });

  it('settles the real seconds, saves the transcript and hangs up when the user ends', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPlan(t, userId, 'pro_3m_150');
    const { asUser, sessionId } = await startCall(t, userId);

    vi.advanceTimersByTime(42_000);
    const { usedSeconds } = await asUser.mutation(api.voiceInterviews.end, {
      sessionId,
      reason: 'user',
      transcript: [
        { speaker: 'interviewer', text: 'Háblame de ti.' },
        { speaker: 'candidate', text: 'Soy product manager.' },
      ],
    });
    expect(usedSeconds).toBe(42);
    await flush(t);

    expect(hangupCalls(fetchMock)).toEqual(['https://api.openai.com/v1/realtime/calls/rtc_test_call_123456/hangup']);
    const session = await t.run((ctx) => ctx.db.get(sessionId));
    expect(session).toMatchObject({ status: 'ended', endReason: 'user', usedSeconds: 42 });
    expect(session?.transcript).toHaveLength(2);
    expect((await asUser.query(api.voiceInterviews.getMyQuota, {}))?.usedSeconds).toBe(42);
  });

  it('keeps no more transcript than the call could have spoken', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPlan(t, userId, 'pro_3m_150');
    const { asUser, sessionId } = await startCall(t, userId);

    // A 10-second call cannot carry a 9,000-character interview.
    vi.advanceTimersByTime(10_000);
    await asUser.mutation(api.voiceInterviews.end, {
      sessionId,
      reason: 'user',
      transcript: [
        { speaker: 'interviewer', text: 'Háblame de ti.' },
        { speaker: 'candidate', text: 'a'.repeat(4000) },
        { speaker: 'interviewer', text: 'b'.repeat(1000) },
        { speaker: 'candidate', text: 'c'.repeat(4000) },
      ],
    });

    const session = await t.run((ctx) => ctx.db.get(sessionId));
    expect(session?.usedSeconds).toBe(10);
    // 25 characters per settled second: 250 in all, the rest is dropped.
    expect(session?.transcript).toEqual([
      { speaker: 'interviewer', text: 'Háblame de ti.' },
      { speaker: 'candidate', text: 'a'.repeat(236) },
    ]);
  });

  it('hangs up at the reservation even if the browser keeps talking', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const { asUser, sessionId, reservedSeconds } = await startCall(t, userId);
    expect(reservedSeconds).toBe(180);

    // Heartbeats keep the watchdog quiet; only the hard stop can end the call.
    for (let elapsed = 0; elapsed < reservedSeconds; elapsed += 20) {
      vi.advanceTimersByTime(20_000);
      await t.finishInProgressScheduledFunctions();
      if ((await t.run((ctx) => ctx.db.get(sessionId)))?.status !== 'live') break;
      await asUser.mutation(api.voiceInterviews.heartbeat, { sessionId });
    }
    await flush(t);

    const session = await t.run((ctx) => ctx.db.get(sessionId));
    expect(session).toMatchObject({ status: 'ended', endReason: 'limit', usedSeconds: 180 });
    expect(hangupCalls(fetchMock)).toHaveLength(1);

    // The browser's transcript still arrives after the server hang-up, and its
    // claim of a different reason does not change the settled call.
    await asUser.mutation(api.voiceInterviews.end, {
      sessionId,
      reason: 'user',
      transcript: [{ speaker: 'candidate', text: 'Y por eso lo lancé.' }],
    });
    const after = await t.run((ctx) => ctx.db.get(sessionId));
    expect(after).toMatchObject({ endReason: 'limit', usedSeconds: 180 });
    expect(after?.transcript).toEqual([{ speaker: 'candidate', text: 'Y por eso lo lancé.' }]);

    // The trial minutes are spent.
    await expect(asUser.mutation(api.voiceInterviews.reserve, reserveArgs)).rejects.toThrow(/NO_MINUTES/);
  });

  it('closes a call whose browser went quiet', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPlan(t, userId, 'pro_3m_150');
    const { sessionId } = await startCall(t, userId);

    vi.advanceTimersByTime(61_000);
    await t.finishInProgressScheduledFunctions();
    await flush(t);

    const session = await t.run((ctx) => ctx.db.get(sessionId));
    expect(session).toMatchObject({ status: 'ended', endReason: 'stale', usedSeconds: 61 });
    expect(hangupCalls(fetchMock)).toHaveLength(1);
  });

  it('closes the previous call when a new one starts', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPlan(t, userId, 'pro_3m_150');
    const first = await startCall(t, userId, 'rtc_first_call_123456');
    vi.advanceTimersByTime(10_000);
    await startCall(t, userId, 'rtc_second_call_12345');
    await flush(t);

    expect(await t.run((ctx) => ctx.db.get(first.sessionId))).toMatchObject({
      status: 'ended',
      endReason: 'replaced',
      usedSeconds: 10,
    });
    expect(hangupCalls(fetchMock)).toEqual(['https://api.openai.com/v1/realtime/calls/rtc_first_call_123456/hangup']);
  });

  it('rate-limits call creation per user', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, { isAdmin: true });
    const asUser = t.withIdentity({ subject: userId });
    for (let i = 0; i < 8; i++) await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
    await expect(asUser.mutation(api.voiceInterviews.reserve, reserveArgs)).rejects.toThrow(/RATE_LIMITED/);
  });

  it("never lets another user read, end or keep alive someone's call", async () => {
    const t = makeConvexTest();
    const owner = await seedUser(t);
    const intruder = t.withIdentity({ subject: await seedUser(t, { email: 'intruder@test.com' }) });
    const { sessionId } = await startCall(t, owner);

    expect(await intruder.query(api.voiceInterviews.getSession, { sessionId })).toBeNull();
    await expect(intruder.mutation(api.voiceInterviews.heartbeat, { sessionId })).rejects.toThrow(/NOT_FOUND/);
    await expect(
      intruder.mutation(api.voiceInterviews.end, { sessionId, reason: 'user', transcript: [] }),
    ).rejects.toThrow(/NOT_FOUND/);
    await expect(
      intruder.mutation(api.voiceInterviews.attachCall, {
        bridgeSecret: BRIDGE_SECRET,
        sessionId,
        callId: 'rtc_x_123456',
      }),
    ).rejects.toThrow(/NOT_FOUND/);
  });

  it('releases a reservation whose call could not be minted', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const { sessionId } = await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
    await asUser.mutation(api.voiceInterviews.failReservation, { bridgeSecret: BRIDGE_SECRET, sessionId });
    expect((await asUser.query(api.voiceInterviews.getMyQuota, {}))?.remainingSeconds).toBe(180);
  });
});

describe('voiceInterviews.hangup retries', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.OPENAI_API_KEY = 'test-key';
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });

  it('retries a failed hang-up with growing delays until OpenAI accepts it', async () => {
    const statuses = [500, 503, 200];
    const fetchMock = vi.fn(async () => new Response(null, { status: statuses.shift() ?? 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = makeConvexTest();

    await t.action(internal.voiceInterviews.hangup, { callId: 'rtc_retry_123456' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4_000);
    await t.finishInProgressScheduledFunctions();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_001);
    await t.finishInProgressScheduledFunctions();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(15_001);
    await t.finishInProgressScheduledFunctions();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(10 * 60_000);
    await t.finishInProgressScheduledFunctions();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('gives up after five attempts and retries a network error too', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('network down');
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = makeConvexTest();

    await t.action(internal.voiceInterviews.hangup, { callId: 'rtc_retry_123456' });
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(10 * 60_000);
      await t.finishInProgressScheduledFunctions();
    }
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe('voiceInterviews.getMyPendingAnalysis', () => {
  it('offers the latest finished call that has answers and no report', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const insert = (fields: Record<string, unknown>) =>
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
          createdAt: Date.now(),
          ...fields,
        }),
      );

    await insert({ transcript: [{ speaker: 'interviewer', text: 'Hola' }] });
    expect(await asUser.query(api.voiceInterviews.getMyPendingAnalysis, {})).toBeNull();

    const sessionId = await insert({ transcript: [{ speaker: 'candidate', text: 'Soy PM' }] });
    expect(await asUser.query(api.voiceInterviews.getMyPendingAnalysis, {})).toMatchObject({ sessionId, role: 'PM' });

    const other = t.withIdentity({ subject: await seedUser(t, { email: 'other@test.com' }) });
    expect(await other.query(api.voiceInterviews.getMyPendingAnalysis, {})).toBeNull();
  });

  it('does not offer a call too short to have been an interview', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await t.run((ctx) =>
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
        usedSeconds: 12,
        createdAt: Date.now(),
        transcript: [{ speaker: 'candidate', text: 'Soy PM' }],
      }),
    );
    expect(await t.withIdentity({ subject: userId }).query(api.voiceInterviews.getMyPendingAnalysis, {})).toBeNull();
  });
});

describe('voiceInterviews live feedback and context', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  async function liveCall(t: T, userId: Id<'users'>, liveFeedback: boolean) {
    return await t.run((ctx) =>
      ctx.db.insert('voiceInterviewSessions', {
        userId,
        status: 'live',
        company: 'amazon',
        role: 'PM',
        interviewType: 'mixed',
        durationMinutes: 10,
        language: 'es',
        metered: true,
        reservedSeconds: 720,
        createdAt: Date.now(),
        startedAt: Date.now(),
        liveFeedback,
      }),
    );
  }

  it('records coach tips only for calls started with live feedback, and bills every call', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const tip = {
      bridgeSecret: BRIDGE_SECRET,
      turnIndex: 1,
      question: 'Q',
      text: 'Bien: claro.',
      inputTokens: 100,
      outputTokens: 20,
    };

    const on = await liveCall(t, userId, true);
    // A tip recorded without its reservation is billed but not stored.
    await asUser.mutation(api.voiceInterviews.recordCoachTip, {
      ...tip,
      sessionId: on,
      inputTokens: 0,
      outputTokens: 0,
    });
    expect((await t.run((ctx) => ctx.db.get(on)))?.coachTips).toBeUndefined();
    await asUser.mutation(api.voiceInterviews.reserveCoachTip, { bridgeSecret: BRIDGE_SECRET, sessionId: on });
    await asUser.mutation(api.voiceInterviews.recordCoachTip, { ...tip, sessionId: on, reserved: true });
    const session = await t.run((ctx) => ctx.db.get(on));
    expect(session?.coachTips).toEqual([{ turnIndex: 1, question: 'Q', text: 'Bien: claro.' }]);
    // The reservation counted the call; recording it adds only its tokens.
    expect(session?.coachUsage).toEqual({ inputTokens: 100, outputTokens: 20, tips: 1 });
    // The tip's tokens also reach the daily AI spend ledger (gpt-6-luna: USD 0.10 / 0.50 per M).
    const spend = await t.run((ctx) => ctx.db.query('aiSpendDaily').collect());
    expect(spend.find((row) => row.userId === userId)).toMatchObject({ jobs: 1, inputTokens: 100, outputTokens: 20 });
    expect(spend.find((row) => row.userId === userId)?.costUsd).toBeCloseTo(0.00002, 12);

    // A call without live feedback stores no tip, but what was billed still reaches the ledger.
    const off = await liveCall(t, userId, false);
    await asUser.mutation(api.voiceInterviews.recordCoachTip, { ...tip, sessionId: off, reserved: true });
    expect((await t.run((ctx) => ctx.db.get(off)))?.coachTips).toBeUndefined();
    const spendAfter = await t.run((ctx) => ctx.db.query('aiSpendDaily').collect());
    expect(spendAfter.find((row) => row.userId === userId)).toMatchObject({ inputTokens: 200, outputTokens: 40 });
    const intruder = t.withIdentity({ subject: await seedUser(t, { email: 'x@test.com' }) });
    await expect(intruder.mutation(api.voiceInterviews.recordCoachTip, { ...tip, sessionId: on })).rejects.toThrow(
      /NOT_FOUND/,
    );
  });

  it('caps coach calls by slots reserved, so reusing a turnIndex cannot buy more', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const sessionId = await liveCall(t, userId, true);
    const reserve = () =>
      asUser.mutation(api.voiceInterviews.reserveCoachTip, { bridgeSecret: BRIDGE_SECRET, sessionId });
    const tip = {
      bridgeSecret: BRIDGE_SECRET,
      sessionId,
      question: 'Q',
      text: 'Bien.',
      inputTokens: 1,
      outputTokens: 1,
    };

    for (let i = 0; i < 40; i++) {
      expect(await reserve()).toBe('reserved');
      await asUser.mutation(api.voiceInterviews.recordCoachTip, { ...tip, turnIndex: 0, reserved: true });
    }
    const session = await t.run((ctx) => ctx.db.get(sessionId));
    expect(session?.coachTips).toHaveLength(1);
    expect(session?.coachUsage?.tips).toBe(40);
    expect(await reserve()).toBe('limit');
    expect((await asUser.query(api.voiceInterviews.getSession, { sessionId }))?.coachTipsUsed).toBe(40);
  });

  it('reserves parallel coach slots atomically and gives back a slot whose call failed', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const sessionId = await liveCall(t, userId, true);
    await t.run((ctx) => ctx.db.patch(sessionId, { coachUsage: { inputTokens: 0, outputTokens: 0, tips: 38 } }));
    const args = { bridgeSecret: BRIDGE_SECRET, sessionId };

    const results = await Promise.all(
      Array.from({ length: 5 }, () => asUser.mutation(api.voiceInterviews.reserveCoachTip, args)),
    );
    expect(results.filter((result) => result === 'reserved')).toHaveLength(2);
    expect(results.filter((result) => result === 'limit')).toHaveLength(3);

    await asUser.mutation(api.voiceInterviews.releaseCoachTip, args);
    expect(await asUser.mutation(api.voiceInterviews.reserveCoachTip, args)).toBe('reserved');

    const off = await liveCall(t, userId, false);
    expect(await asUser.mutation(api.voiceInterviews.reserveCoachTip, { ...args, sessionId: off })).toBe('off');
    await expect(asUser.mutation(api.voiceInterviews.reserveCoachTip, { sessionId })).rejects.toThrow(
      /Unauthorized server-bridge call/,
    );
    const intruder = t.withIdentity({ subject: await seedUser(t, { email: 'y@test.com' }) });
    await expect(intruder.mutation(api.voiceInterviews.reserveCoachTip, args)).rejects.toThrow(/NOT_FOUND/);
  });

  it("lists the caller's active candidaturas and CVs, preferring the CV tailored to the candidatura", async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const now = Date.now();
    const { activeJob } = await t.run(async (ctx) => {
      const activeJob = await ctx.db.insert('jobApplications', {
        userId,
        company: 'Cabify',
        role: 'Analyst',
        jobDescription: 'SQL',
        status: 'applied',
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('jobApplications', {
        userId,
        company: 'Old',
        role: 'X',
        status: 'rejected',
        createdAt: now - 10,
        updatedAt: now - 10,
      });
      return { activeJob };
    });
    const asUser = t.withIdentity({ subject: userId });
    const context = await asUser.query(api.voiceInterviews.getInterviewContext, {});
    expect(context?.applications.map((app) => app.company)).toEqual(['Cabify']);
    expect(context?.defaultApplicationId).toBe(activeJob);
    expect(context?.cvOptions).toEqual([]);
    expect(context?.defaultCv).toBeNull();

    const other = t.withIdentity({ subject: await seedUser(t, { email: 'y@test.com' }) });
    expect((await other.query(api.voiceInterviews.getInterviewContext, {}))?.applications).toEqual([]);
  });

  it("refuses a CV that is not the caller's", async () => {
    const t = makeConvexTest();
    const owner = await seedUser(t);
    const roastId = await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId: owner,
        cvContent: 'CV',
        brutalityLevel: 'honest',
        analysis: {
          atsScore: { score: 1, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 1,
          percentile: 'x',
          sixSecondVerdict: 'x',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'x',
        },
        createdAt: Date.now(),
      } as never),
    );
    const intruder = t.withIdentity({ subject: await seedUser(t, { email: 'z@test.com' }) });
    await expect(
      intruder.mutation(api.voiceInterviews.reserve, { ...reserveArgs, cvSource: { kind: 'roast', id: roastId } }),
    ).rejects.toThrow(/NOT_FOUND/);
  });
});
