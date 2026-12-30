// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { renderAiSpendDigest, spendAlertThresholds } from '../../../convex/lib/aiSpend';
import { utcDay } from '../../../convex/lib/utils';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * The tokens every job billed are kept on the job, and a daily
 * ledger (total and per user) prices them with the model registry, so the
 * owner can see spend without the OpenAI invoice.
 */

async function processingJob(t: ReturnType<typeof makeConvexTest>, userId: Id<'users'>) {
  return t.run((ctx) =>
    ctx.db.insert('aiJobs', {
      userId,
      type: 'extractJob',
      status: 'processing',
      systemPrompt: 'system',
      userMessage: '[]',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'gpt-5.6-terra',
      maxTokens: 100,
      temperature: 0,
      createdAt: Date.now(),
    }),
  );
}

async function ledger(t: ReturnType<typeof makeConvexTest>) {
  return t.run((ctx) => ctx.db.query('aiSpendDaily').collect());
}

describe('AI spend ledger', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores the usage on a completed job and adds it to the day total and the user row', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'spend@test.com' }));
    const jobId = await processingJob(t, userId);

    await t.mutation(internal.aiJobs.completeJob, {
      jobId,
      result: { ok: true },
      modelUsed: 'gpt-5.6-terra',
      usage: { inputTokens: 1_000, outputTokens: 500, costUsd: 0.008 },
    });

    const job = await t.run((ctx) => ctx.db.get(jobId));
    expect(job).toMatchObject({ inputTokens: 1_000, outputTokens: 500, costUsd: 0.008 });
    const rows = await ledger(t);
    const day = utcDay(Date.now());
    expect(rows.find((row) => row.userId === undefined)).toMatchObject({
      day,
      jobs: 1,
      inputTokens: 1_000,
      outputTokens: 500,
      costUsd: 0.008,
    });
    expect(rows.find((row) => row.userId === userId)).toMatchObject({ day, jobs: 1, costUsd: 0.008 });
  });

  it('records what a failed job cost too', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'failed-spend@test.com' }));
    const first = await processingJob(t, userId);
    const second = await processingJob(t, userId);

    await t.mutation(internal.aiJobs.failJob, {
      jobId: first,
      error: AI_JOB_ERRORS.malformedToolOutput,
      usage: { inputTokens: 300, outputTokens: 200, costUsd: 0.003 },
    });
    await t.mutation(internal.aiJobs.failJob, {
      jobId: second,
      error: AI_JOB_ERRORS.malformedToolOutput,
      usage: { inputTokens: 100, outputTokens: 100, costUsd: 0.001 },
    });

    expect(await t.run((ctx) => ctx.db.get(first))).toMatchObject({ status: 'failed', costUsd: 0.003 });
    const total = (await ledger(t)).find((row) => row.userId === undefined);
    expect(total).toMatchObject({ jobs: 2, inputTokens: 400, outputTokens: 300 });
    expect(total?.costUsd).toBeCloseTo(0.004, 10);
  });

  it('keeps the usage of a call that finished after the watchdog timed its job out, once', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'late@test.com' }));
    const jobId = await processingJob(t, userId);
    // The watchdog fails the job without usage: it never saw the provider call.
    await t.run((ctx) => ctx.db.patch(jobId, { status: 'failed', error: AI_JOB_ERRORS.timeout }));

    const late = {
      result: { ok: true },
      modelUsed: 'gpt-5.6-terra',
      usage: { inputTokens: 7, outputTokens: 3, costUsd: 0.25 },
    };
    await t.mutation(internal.aiJobs.completeJob, { jobId, ...late });
    await t.mutation(internal.aiJobs.failJob, {
      jobId,
      error: 'x',
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 1 },
    });

    const job = await t.run((ctx) => ctx.db.get(jobId));
    // Still the watchdog's failure (the result is not resurrected), but the spend is kept.
    expect(job).toMatchObject({ status: 'failed', error: AI_JOB_ERRORS.timeout, costUsd: 0.25, inputTokens: 7 });
    const rows = await ledger(t);
    expect(rows.find((row) => row.userId === undefined)).toMatchObject({ jobs: 1, costUsd: 0.25 });
    expect(rows.find((row) => row.userId === userId)).toMatchObject({ jobs: 1, costUsd: 0.25 });
  });

  it('does not count again a terminal job whose usage is already recorded', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'twice@test.com' }));
    const jobId = await processingJob(t, userId);
    await t.mutation(internal.aiJobs.failJob, {
      jobId,
      error: 'x',
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.5 },
    });

    await t.mutation(internal.aiJobs.completeJob, {
      jobId,
      result: { ok: true },
      modelUsed: 'gpt-5.6-terra',
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 1 },
    });

    expect((await ledger(t)).find((row) => row.userId === undefined)).toMatchObject({ jobs: 1, costUsd: 0.5 });
  });

  it('records a Next.js-side call for the signed-in user, priced on the server', async () => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'spend-bridge';
    try {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'assistant@test.com' }));
      const asUser = t.withIdentity({ subject: userId });

      // gpt-6-luna lists at USD 0.10 in / 0.50 out per million tokens.
      await asUser.mutation(api.aiSpend.recordServerUsage, {
        bridgeSecret: 'spend-bridge',
        source: 'assistant',
        inputTokens: 1_000_000,
        outputTokens: 200_000,
      });

      const rows = await ledger(t);
      expect(rows.find((row) => row.userId === userId)).toMatchObject({ jobs: 1, inputTokens: 1_000_000 });
      expect(rows.find((row) => row.userId === userId)?.costUsd).toBeCloseTo(0.2, 10);
      expect(rows.find((row) => row.userId === undefined)?.costUsd).toBeCloseTo(0.2, 10);

      await expect(
        asUser.mutation(api.aiSpend.recordServerUsage, {
          bridgeSecret: 'wrong',
          source: 'assistant',
          inputTokens: 1,
          outputTokens: 1,
        }),
      ).rejects.toThrow();
      await expect(
        t.mutation(api.aiSpend.recordServerUsage, {
          bridgeSecret: 'spend-bridge',
          source: 'assistant',
          inputTokens: 1,
          outputTokens: 1,
        }),
      ).rejects.toThrow();
      expect(await ledger(t)).toHaveLength(2);
    } finally {
      delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    }
  });

  it('records a synchronous MCP call, which has no job row', async () => {
    const t = makeConvexTest();

    await t.mutation(internal.aiSpend.recordUsage, {
      usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5 },
    });

    const rows = await ledger(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ day: utcDay(Date.now()), jobs: 1, costUsd: 0.5 });
    expect(rows[0].userId).toBeUndefined();
  });

  it('summarises a day for the digest, with the users over the per-user threshold first', async () => {
    const t = makeConvexTest();
    const [heavy, light] = await t.run(async (ctx) => [
      await ctx.db.insert('users', { email: 'heavy@test.com' }),
      await ctx.db.insert('users', { email: 'light@test.com' }),
    ]);
    await t.mutation(internal.aiSpend.recordUsage, {
      userId: heavy,
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 4 },
    });
    await t.mutation(internal.aiSpend.recordUsage, {
      userId: light,
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.25 },
    });

    const digest = await t.query(internal.aiSpend.getDigestData, {
      day: utcDay(Date.now()),
      userThresholdUsd: 2,
    });

    expect(digest.total).toMatchObject({ jobs: 2 });
    expect(digest.total.costUsd).toBeCloseTo(4.25, 10);
    expect(digest.usersOverThreshold).toEqual([{ email: 'heavy@test.com', jobs: 1, costUsd: 4 }]);
  });

  it('starts a new ledger row at UTC midnight', () => {
    expect(utcDay(Date.UTC(2026, 9, 20, 23, 59))).toBe('2026-10-20');
    expect(utcDay(Date.UTC(2026, 9, 21, 0, 0))).toBe('2026-10-21');
  });
});

describe('AI spend in the daily digest', () => {
  const quietDay = { total: { jobs: 3, inputTokens: 900, outputTokens: 300, costUsd: 0.12 }, usersOverThreshold: [] };

  it('reads the thresholds from the env, with safe defaults', () => {
    expect(spendAlertThresholds({})).toEqual({ dailyUsd: 10, userDailyUsd: 2 });
    expect(spendAlertThresholds({ AI_DAILY_SPEND_ALERT_USD: '25', AI_USER_DAILY_SPEND_ALERT_USD: '5' })).toEqual({
      dailyUsd: 25,
      userDailyUsd: 5,
    });
    // A typo must not silence the alert: invalid values fall back to the default.
    expect(spendAlertThresholds({ AI_DAILY_SPEND_ALERT_USD: 'ten', AI_USER_DAILY_SPEND_ALERT_USD: '-1' })).toEqual({
      dailyUsd: 10,
      userDailyUsd: 2,
    });
  });

  it('reports the day total without an alert under the threshold', () => {
    const section = renderAiSpendDigest('2026-10-19', quietDay, { dailyUsd: 10, userDailyUsd: 2 });

    expect(section.alert).toBe(false);
    expect(section.html).toContain('2026-10-19');
    expect(section.html).toContain('USD 0.12');
    expect(section.html).toContain('3 trabajo');
  });

  it('raises the alert when the day total reaches the threshold', () => {
    const section = renderAiSpendDigest(
      '2026-10-19',
      { ...quietDay, total: { ...quietDay.total, costUsd: 10 } },
      { dailyUsd: 10, userDailyUsd: 2 },
    );

    expect(section.alert).toBe(true);
    expect(section.html).toContain('supera el umbral de USD 10.00');
  });

  it('raises the alert and names the user when one account spends past its threshold', () => {
    const section = renderAiSpendDigest(
      '2026-10-19',
      { ...quietDay, usersOverThreshold: [{ email: 'heavy<b>@test.com', jobs: 40, costUsd: 3.5 }] },
      { dailyUsd: 10, userDailyUsd: 2 },
    );

    expect(section.alert).toBe(true);
    expect(section.html).toContain('heavy&lt;b&gt;@test.com');
    expect(section.html).toContain('USD 3.50');
  });
});
