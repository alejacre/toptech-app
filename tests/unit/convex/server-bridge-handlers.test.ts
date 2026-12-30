// @vitest-environment node
/**
 * Real-handler tests (convex-test) for the server-bridge-gated and
 * abuse-hardened public mutations: a browser must not be able to call
 * ipRateLimit.checkAndIncrement without the bridge secret, and
 * featureEvents.track must reject junk that would let anonymous callers
 * spam the table.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
});
afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET_PREVIOUS;
});

describe('ipRateLimit.checkAndIncrement', () => {
  const args = { ip: '1.2.3.4', endpoint: '/api/test', windowMs: 60_000, maxRequests: 2 };

  it('rejects calls without the bridge secret (browser cannot poison windows)', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.ipRateLimit.checkAndIncrement, args)).rejects.toThrow(
      /Unauthorized server-bridge call/,
    );
  });

  it('rejects calls with a wrong secret', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.ipRateLimit.checkAndIncrement, { ...args, bridgeSecret: 'nope' })).rejects.toThrow(
      /Unauthorized server-bridge call/,
    );
  });

  it('fails closed when the secret is not configured in the env', async () => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    const t = makeConvexTest();
    await expect(t.mutation(api.ipRateLimit.checkAndIncrement, { ...args, bridgeSecret: 'x' })).rejects.toThrow(
      /not configured/,
    );
  });

  it('accepts the previous secret while a rotation is in progress, and only then', async () => {
    const t = makeConvexTest();
    const call = (bridgeSecret: string) => t.mutation(api.ipRateLimit.checkAndIncrement, { ...args, bridgeSecret });

    await expect(call('old-secret')).rejects.toThrow(/Unauthorized server-bridge call/);
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET_PREVIOUS = 'old-secret';
    await expect(call('old-secret')).resolves.toMatchObject({ allowed: true });
    await expect(call(BRIDGE_SECRET)).resolves.toMatchObject({ allowed: true });
  });

  it('counts requests within the window and blocks past maxRequests', async () => {
    const t = makeConvexTest();
    const call = () => t.mutation(api.ipRateLimit.checkAndIncrement, { ...args, bridgeSecret: BRIDGE_SECRET });

    const first = await call();
    expect(first).toMatchObject({ allowed: true, remaining: 1 });

    const second = await call();
    expect(second).toMatchObject({ allowed: true, remaining: 0 });

    const third = await call();
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
  });

  it('isolates counters per endpoint', async () => {
    const t = makeConvexTest();
    await t.mutation(api.ipRateLimit.checkAndIncrement, { ...args, bridgeSecret: BRIDGE_SECRET });
    const other = await t.mutation(api.ipRateLimit.checkAndIncrement, {
      ...args,
      endpoint: '/api/other',
      bridgeSecret: BRIDGE_SECRET,
    });
    expect(other).toMatchObject({ allowed: true, remaining: 1 });
  });
});

describe('ipRateLimit.cleanupExpired', () => {
  const NOW = Date.UTC(2026, 9, 1, 12, 0, 0);
  const HOUR_MS = 60 * 60 * 1000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a 24 h counter that is still open and deletes one past its window', async () => {
    // TTS, upload, transcription and MCP failure caps share this table with 24 h windows.
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('ipRateLimits', {
        ip: 'open',
        endpoint: 'tts:synthesize',
        count: 100,
        windowStart: NOW - 23 * HOUR_MS,
      });
      await ctx.db.insert('ipRateLimits', {
        ip: 'expired',
        endpoint: 'tts:synthesize',
        count: 100,
        windowStart: NOW - 26 * HOUR_MS,
      });
    });

    await expect(t.mutation(internal.ipRateLimit.cleanupExpired, {})).resolves.toEqual({ deletedEntries: 1 });

    const rows = await t.run((ctx) => ctx.db.query('ipRateLimits').collect());
    expect(rows.map((row) => row.ip)).toEqual(['open']);
  });

  it('deletes a backlog in bounded batches and schedules a run for the rest', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert('ipRateLimits', {
          ip: `ip-${i}`,
          endpoint: '/api/test',
          count: 1,
          windowStart: NOW - 30 * HOUR_MS,
        });
      }
    });

    await expect(t.mutation(internal.ipRateLimit.cleanupExpired, {})).resolves.toEqual({ deletedEntries: 500 });
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled).toEqual([
      expect.objectContaining({ name: 'ipRateLimit:cleanupExpired', state: { kind: 'pending' } }),
    ]);

    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await t.run((ctx) => ctx.db.query('ipRateLimits').collect())).toEqual([]);
  });
});

describe('featureEvents.track', () => {
  async function signedIn(t: ConvexTestHarness, isAdmin = false) {
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'events@test.com', isAdmin }));
    return t.withIdentity({ subject: userId as string });
  }

  it('inserts a funnel event for a valid feature/event pair from a signed-in user', async () => {
    const t = makeConvexTest();
    const asUser = await signedIn(t);
    await asUser.mutation(api.featureEvents.track, { feature: 'cvRoast', event: 'started' });

    const rows = await t.run(async (ctx) => ctx.db.query('featureEvents').take(10));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ feature: 'cvRoast', event: 'started' });
  });

  it('rejects anonymous callers (no unauthenticated row growth)', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.featureEvents.track, { feature: 'cvRoast', event: 'started' })).rejects.toThrow();
    const rows = await t.run(async (ctx) => ctx.db.query('featureEvents').take(10));
    expect(rows).toHaveLength(0);
  });

  it('rejects unknown feature strings (locked to literal unions)', async () => {
    const t = makeConvexTest();
    const asUser = await signedIn(t);
    await expect(
      asUser.mutation(api.featureEvents.track, { feature: 'anything' as never, event: 'started' }),
    ).rejects.toThrow();
  });

  it('never stores free-text metadata, only an enumerated source', async () => {
    const t = makeConvexTest();
    const asUser = await signedIn(t);
    // A tab still running the previous bundle sends metadata: accepted, dropped.
    await asUser.mutation(api.featureEvents.track, {
      feature: 'salary',
      event: 'started',
      metadata: 'my email is someone@example.com',
    });
    await asUser.mutation(api.featureEvents.track, { feature: 'salary', event: 'completed', source: 'mcp' });

    const rows = await t.run(async (ctx) => ctx.db.query('featureEvents').collect());
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.metadata)).toEqual([undefined, undefined]);
    expect(rows[1]).toMatchObject({ feature: 'salary', event: 'completed', source: 'mcp' });
  });

  it('caps events per user per hour and drops the excess silently', async () => {
    const t = makeConvexTest();
    const asUser = await signedIn(t);
    for (let i = 0; i < 125; i++) {
      await asUser.mutation(api.featureEvents.track, { feature: 'linkedin', event: 'started' });
    }
    const rows = await t.run(async (ctx) => ctx.db.query('featureEvents').collect());
    expect(rows).toHaveLength(120);
  });

  it('retention sweep drops events older than 180 days and keeps recent ones', async () => {
    const t = makeConvexTest();
    const day = 24 * 60 * 60 * 1000;
    await t.run(async (ctx) => {
      await ctx.db.insert('featureEvents', { feature: 'cvRoast', event: 'started', createdAt: Date.now() - 181 * day });
      await ctx.db.insert('featureEvents', { feature: 'cvRoast', event: 'started', createdAt: Date.now() - 179 * day });
    });
    await t.mutation(internal.featureEvents.cleanupOld, {});
    const rows = await t.run(async (ctx) => ctx.db.query('featureEvents').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].createdAt).toBeGreaterThan(Date.now() - 180 * day);
  });

  it('includes jobFit events in admin funnel reports', async () => {
    const t = makeConvexTest();
    const asAdmin = await signedIn(t, true);
    await asAdmin.mutation(api.featureEvents.track, { feature: 'jobFit', event: 'started' });
    await asAdmin.mutation(api.featureEvents.track, { feature: 'jobFit', event: 'completed' });

    const stats = await asAdmin.query(api.featureEvents.getFunnelStats, {});
    expect(stats).toContainEqual({
      feature: 'jobFit',
      started: 1,
      completed: 1,
      errors: 0,
      conversionRate: 100,
    });
  });

  describe('feature funnel daily counters', () => {
    const DAY = 24 * 60 * 60 * 1000;

    it('answers from per-day counters, not by reading every event in the window', async () => {
      const t = makeConvexTest();
      const asAdmin = await signedIn(t, true);
      await asAdmin.mutation(api.featureEvents.track, { feature: 'cvRoast', event: 'started' });
      await asAdmin.mutation(api.featureEvents.track, { feature: 'cvRoast', event: 'started' });
      await asAdmin.mutation(api.featureEvents.track, { feature: 'cvRoast', event: 'completed' });

      const counters = await t.run((ctx) => ctx.db.query('featureEventDailyCounts').collect());
      expect(counters.map(({ feature, event, count }) => [feature, event, count]).sort()).toEqual([
        ['cvRoast', 'completed', 1],
        ['cvRoast', 'started', 2],
      ]);
      // Raw rows no longer feed the report: removing them leaves the numbers as they are.
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query('featureEvents').collect()) await ctx.db.delete(row._id);
      });
      expect(await asAdmin.query(api.featureEvents.getFunnelStats, {})).toContainEqual({
        feature: 'cvRoast',
        started: 2,
        completed: 1,
        errors: 0,
        conversionRate: 50,
      });
    });

    it('the one-off rebuild counts events stored before the counters, once, however often it runs', async () => {
      vi.useFakeTimers();
      try {
        const t = makeConvexTest();
        const asAdmin = await signedIn(t, true);
        await t.run(async (ctx) => {
          await ctx.db.insert('featureEvents', {
            feature: 'salary',
            event: 'started',
            createdAt: Date.now() - 3 * DAY,
          });
          await ctx.db.insert('featureEvents', { feature: 'salary', event: 'error', createdAt: Date.now() - 3 * DAY });
          await ctx.db.insert('featureEvents', {
            feature: 'salary',
            event: 'started',
            createdAt: Date.now() - 40 * DAY,
          });
        });
        await asAdmin.mutation(api.featureEvents.track, { feature: 'salary', event: 'completed' });

        for (let run = 0; run < 2; run++) {
          await t.mutation(internal.featureEvents.rebuildDailyCounts, {});
          // One scheduled call per day, back to the 180-day retention limit.
          await t.finishAllScheduledFunctions(vi.runAllTimers, 400);
        }

        const salary = (days: number) =>
          asAdmin
            .query(api.featureEvents.getFunnelStats, { days })
            .then((stats) => stats.find((row) => row.feature === 'salary'));
        expect(await salary(30)).toEqual({
          feature: 'salary',
          started: 1,
          completed: 1,
          errors: 1,
          conversionRate: 100,
        });
        expect(await salary(60)).toMatchObject({ started: 2 });
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe('whitelist.add', () => {
  it('rejects non-admin callers', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => ctx.db.insert('users', { email: 'user@test.com' }));
    const asUser = t.withIdentity({ subject: userId as string });
    await expect(asUser.mutation(api.whitelist.add, { email: 'vip@test.com' })).rejects.toThrow(/Not authorized/);
  });

  it('adds a canonicalized email once and reports duplicates', async () => {
    const t = makeConvexTest();
    const adminId = await t.run(async (ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));
    const asAdmin = t.withIdentity({ subject: adminId as string });

    const first = await asAdmin.mutation(api.whitelist.add, { email: 'VIP+tag@Test.com' });
    expect(first.alreadyExisted).toBe(false);

    const second = await asAdmin.mutation(api.whitelist.add, { email: first.email });
    expect(second.alreadyExisted).toBe(true);

    const rows = await t.run(async (ctx) => ctx.db.query('whitelistedEmails').take(10));
    expect(rows).toHaveLength(1);
  });
});
