// @vitest-environment node
/**
 * Each user's lifetime voice seconds live in one tableCounts counter: the call
 * settlement adds them once, account erasure removes them, a paginated
 * backfill seeds calls settled before the counter, and the admin users list
 * reads the counter instead of the user's (large) call documents.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { decrementCounts } from '../../../convex/lib/tableCounts';
import { VOICE_CHARGED_SECONDS_SEEDED } from '../../../convex/lib/tables';
import { voiceChargedSecondsKey } from '../../../convex/lib/voiceChargedSeconds';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

const BRIDGE_SECRET = 'voice-counter-bridge';
const reserveArgs = {
  bridgeSecret: BRIDGE_SECRET,
  company: 'amazon',
  role: 'Product Manager',
  interviewType: 'mixed' as const,
  durationMinutes: 15 as const,
  language: 'es' as const,
};

type SessionFields = Pick<Doc<'voiceInterviewSessions'>, 'status'> &
  Partial<
    Pick<Doc<'voiceInterviewSessions'>, 'usedSeconds' | 'reservedSeconds' | 'countedInChargedSeconds' | 'createdAt'>
  >;

function insertSession(t: ConvexTestHarness, userId: Id<'users'>, fields: SessionFields) {
  return t.run((ctx) =>
    ctx.db.insert('voiceInterviewSessions', {
      userId,
      company: 'amazon',
      role: 'PM',
      interviewType: 'mixed',
      durationMinutes: 10,
      language: 'es',
      metered: true,
      reservedSeconds: 600,
      createdAt: Date.now(),
      ...fields,
    }),
  );
}

function counterOf(t: ConvexTestHarness, userId: Id<'users'>) {
  return t.run(async (ctx) => {
    const row = await ctx.db
      .query('tableCounts')
      .withIndex('by_tableName', (q) => q.eq('tableName', voiceChargedSecondsKey(userId)))
      .first();
    return row?.count ?? null;
  });
}

function seeded(t: ConvexTestHarness) {
  return t.run(async (ctx) =>
    Boolean(
      await ctx.db
        .query('tableCounts')
        .withIndex('by_tableName', (q) => q.eq('tableName', VOICE_CHARGED_SECONDS_SEEDED))
        .first(),
    ),
  );
}

describe('voice call settlement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    process.env.OPENAI_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 })),
    );
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('adds the settled seconds to the counter once and marks the call', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'caller@example.com', isAdmin: true }));
    const caller = asUser(t, userId);
    const { sessionId } = await caller.mutation(api.voiceInterviews.reserve, reserveArgs);
    await caller.mutation(api.voiceInterviews.attachCall, {
      bridgeSecret: BRIDGE_SECRET,
      sessionId,
      callId: 'rtc_counter_call_123456',
    });
    await caller.mutation(api.voiceInterviews.heartbeat, { sessionId });

    vi.advanceTimersByTime(42_000);
    await caller.mutation(api.voiceInterviews.end, { sessionId, reason: 'user', transcript: [] });
    // A second end of the same call changes nothing.
    await caller.mutation(api.voiceInterviews.end, { sessionId, reason: 'user', transcript: [] });

    expect(await counterOf(t, userId)).toBe(42);
    expect(await t.run((ctx) => ctx.db.get(sessionId))).toMatchObject({
      status: 'ended',
      usedSeconds: 42,
      countedInChargedSeconds: true,
    });
  });
});

describe('voice counter on deletion', () => {
  it('takes out only the seconds a deleted call had added', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'deleted@example.com' }));
    const counted = await insertSession(t, userId, { status: 'ended', usedSeconds: 60, countedInChargedSeconds: true });
    const uncounted = await insertSession(t, userId, { status: 'ended', usedSeconds: 30 });
    await t.run((ctx) =>
      ctx.db.insert('tableCounts', { tableName: voiceChargedSecondsKey(userId), count: 100, updatedAt: Date.now() }),
    );

    await t.run(async (ctx) => {
      const rows = [await ctx.db.get(counted), await ctx.db.get(uncounted)];
      await decrementCounts(ctx, 'voiceInterviewSessions', rows as Array<Record<string, unknown>>);
    });

    expect(await counterOf(t, userId)).toBe(40);
  });

  it('erases the counter with the account', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'erased@example.com' }));
    await insertSession(t, userId, { status: 'ended', usedSeconds: 60, countedInChargedSeconds: true });
    await t.run((ctx) =>
      ctx.db.insert('tableCounts', { tableName: voiceChargedSecondsKey(userId), count: 60, updatedAt: Date.now() }),
    );
    vi.useFakeTimers();
    try {
      await t.mutation(internal.accountData.eraseStep, {
        subject: { userId, emails: ['erased@example.com'] },
        position: { tableIndex: 0, sourceIndex: 0, keyIndex: 0, cursor: null },
      });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    } finally {
      vi.useRealTimers();
    }

    expect(await t.run((ctx) => ctx.db.get(userId))).toBeNull();
    expect(await counterOf(t, userId)).toBeNull();
  });
});

describe('dataMaintenance.backfillVoiceChargedSeconds', () => {
  async function seedHistory() {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'history@example.com' }));
    // Settled before the counter: 30 + 45. Already counted: 20 (in the counter). Open: never backfilled.
    await insertSession(t, userId, { status: 'ended', usedSeconds: 30 });
    await insertSession(t, userId, { status: 'ended', usedSeconds: 45 });
    await insertSession(t, userId, { status: 'ended', usedSeconds: 20, countedInChargedSeconds: true });
    await insertSession(t, userId, { status: 'live', reservedSeconds: 600 });
    await insertSession(t, userId, { status: 'failed' });
    await t.run((ctx) =>
      ctx.db.insert('tableCounts', { tableName: voiceChargedSecondsKey(userId), count: 20, updatedAt: Date.now() }),
    );
    return { t, userId };
  }

  it('only reports by default', async () => {
    const { t, userId } = await seedHistory();

    const report = await t.action(internal.dataMaintenance.backfillVoiceChargedSeconds, {});

    expect(report).toMatchObject({ dryRun: true, scanned: 5, eligible: 2, updated: 0, seconds: 75, seeded: false });
    expect(await counterOf(t, userId)).toBe(20);
    expect(await seeded(t)).toBe(false);
  });

  it('adds each settled call once, marks the counter seeded, and changes nothing on a rerun', async () => {
    const { t, userId } = await seedHistory();

    const first = await t.action(internal.dataMaintenance.backfillVoiceChargedSeconds, { dryRun: false });
    const second = await t.action(internal.dataMaintenance.backfillVoiceChargedSeconds, { dryRun: false });

    expect(first).toMatchObject({ eligible: 2, updated: 2, seconds: 75, seeded: true });
    expect(second).toMatchObject({ eligible: 0, updated: 0, seeded: true });
    expect(await counterOf(t, userId)).toBe(95);
    expect(await seeded(t)).toBe(true);
  });
});

describe('admin users list voice minutes', () => {
  async function seedListed() {
    const t = makeConvexTest();
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-voice@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', { email: 'talker@example.com' });
      return { adminId, userId };
    });
    // 90 settled seconds in the counter and one open call reserving 60 more.
    await t.run((ctx) =>
      ctx.db.insert('tableCounts', { tableName: voiceChargedSecondsKey(ids.userId), count: 90, updatedAt: now }),
    );
    await insertSession(t, ids.userId, { status: 'live', reservedSeconds: 60, createdAt: now });
    // A settled call the counter already holds is never read again.
    await insertSession(t, ids.userId, { status: 'ended', usedSeconds: 90, countedInChargedSeconds: true });
    const row = async () => {
      const { page } = await asUser(t, ids.adminId).query(api.admin.getUsersWithCredits, {
        paginationOpts: { numItems: 50, cursor: null },
      });
      return page.find((listed) => listed.id === ids.userId)!;
    };
    return { t, row };
  }

  it('reads the counter plus open calls, flagged as a lower bound until the backfill seeds it', async () => {
    const { row } = await seedListed();

    const listed = await row();

    expect(listed.credits.mockInterview.used).toBe(3);
    expect(listed.mockInterviewUsedIsLowerBound).toBe(true);
  });

  it('drops the flag once the counter is seeded', async () => {
    const { t, row } = await seedListed();
    await t.action(internal.dataMaintenance.backfillVoiceChargedSeconds, { dryRun: false });

    const listed = await row();

    expect(listed.credits.mockInterview.used).toBe(3);
    expect(listed.mockInterviewUsedIsLowerBound).toBe(false);
  });
});
