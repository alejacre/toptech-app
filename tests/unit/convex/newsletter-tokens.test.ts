// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, mintUnsubscribeToken } from '../_convex-test-setup';

describe('newsletter unsubscribe tokens', () => {
  it('a token is accepted by the public unsubscribe flow exactly once', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', { email: 'sub@example.com', status: 'active', subscribedAt: Date.now() }),
    );
    const unsubscribeToken = await mintUnsubscribeToken(t, 'sub@example.com');
    const first = await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: unsubscribeToken });
    expect(first.success).toBe(true);
    const second = await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: unsubscribeToken });
    expect(second.success).toBe(false);
  });

  it('links in old emails keep working for a year', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      await t.run((ctx) =>
        ctx.db.insert('newsletterSubscribers', {
          email: 'old@example.com',
          status: 'active',
          subscribedAt: Date.now(),
        }),
      );
      const unsubscribeToken = await mintUnsubscribeToken(t, 'old@example.com');
      const { token: reminderToken } = await t.mutation(internal.jobSearchReminders.createReminderToken, {
        email: 'old@example.com',
      });

      // In steps of 30 days: Bun takes at most 2^32 ms at a time.
      for (let month = 0; month < 10; month++) vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000);
      await t.mutation(internal.newsletterEditions.cleanupExpiredTokens, {});

      expect(
        await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: unsubscribeToken }),
      ).toMatchObject({ success: true, scope: 'newsletter' });
      expect(await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: reminderToken })).toMatchObject({
        success: true,
        scope: 'jobSearch',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('the expired-token sweep chains full batches until the backlog is gone', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      await t.run(async (ctx) => {
        for (let i = 0; i < 501; i++) {
          await ctx.db.insert('newsletterUnsubscribeTokens', {
            email: `x${i}@example.com`,
            token: `t${i}`,
            createdAt: 1,
            expiresAt: 2,
            used: false,
          });
        }
      });
      expect(await t.mutation(internal.newsletterEditions.cleanupExpiredTokens, {})).toEqual({ deleted: 500 });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await t.run((ctx) => ctx.db.query('newsletterUnsubscribeTokens').collect())).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('getNextEditionNumber is admin-only', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await expect(t.query(api.newsletterEditions.getNextEditionNumber, {})).rejects.toThrow();
    expect(
      await t.withIdentity({ subject: adminId as string }).query(api.newsletterEditions.getNextEditionNumber, {}),
    ).toBe(1);
  });
});
