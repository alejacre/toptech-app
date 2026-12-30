// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_RATE_LIMIT_WINDOW_MS, consumeWindow, openWindowCount } from '../../../convex/lib/rateLimit';
import { makeConvexTest } from '../_convex-test-setup';

const HOUR = 60 * 60 * 1000;
const args = { key: 'user:u1', endpoint: '/api/x', limit: 3, windowMs: HOUR };

afterEach(() => vi.useRealTimers());

describe('consumeWindow (the one counter on ipRateLimits)', () => {
  it('allows up to the limit in a window, then refuses without recording the refusal', async () => {
    const t = makeConvexTest();
    const results = await t.run(async (ctx) => {
      const out = [];
      for (let i = 0; i < 4; i += 1) out.push(await consumeWindow(ctx, args));
      return out;
    });
    expect(results.map((r) => [r.allowed, r.remaining])).toEqual([
      [true, 2],
      [true, 1],
      [true, 0],
      [false, 0],
    ]);
    const rows = await t.run((ctx) => ctx.db.query('ipRateLimits').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.count).toBe(3);
  });

  it('adds amounts only while the total stays within the limit', async () => {
    const t = makeConvexTest();
    const allowed = await t.run(async (ctx) => [
      (await consumeWindow(ctx, { ...args, limit: 10, amount: 6 })).allowed,
      (await consumeWindow(ctx, { ...args, limit: 10, amount: 5 })).allowed,
      (await consumeWindow(ctx, { ...args, limit: 10, amount: 4 })).allowed,
    ]);
    expect(allowed).toEqual([true, false, true]);
  });

  it('opens a new window in place once the old one has ended', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T10:00:00Z'));
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i += 1) await consumeWindow(ctx, args);
    });
    vi.setSystemTime(new Date('2026-11-24T11:00:00Z'));
    const next = await t.run((ctx) => consumeWindow(ctx, args));
    expect(next).toMatchObject({ allowed: true, remaining: 2 });
    const rows = await t.run((ctx) => ctx.db.query('ipRateLimits').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.windowStart).toBe(Date.parse('2026-11-24T11:00:00Z'));
  });

  it('refuses a window the cleanup cron would prune while open', async () => {
    const t = makeConvexTest();
    await expect(
      t.run((ctx) => consumeWindow(ctx, { ...args, windowMs: MAX_RATE_LIMIT_WINDOW_MS + 1 })),
    ).rejects.toThrow(/outside/);
  });
});

describe('openWindowCount', () => {
  it('counts a row only while its window is open', () => {
    const row = { count: 2, windowStart: 1_000 };
    expect(openWindowCount(row, HOUR, 1_000)).toBe(2);
    expect(openWindowCount(row, HOUR, 1_000 + HOUR - 1)).toBe(2);
    expect(openWindowCount(row, HOUR, 1_000 + HOUR)).toBe(0);
    expect(openWindowCount(null, HOUR, 1_000)).toBe(0);
  });
});
