// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { UNLIMITED_ACCOUNT_WINDOW_MS } from '../../../convex/lib/billingHelpers';

import { ELITE_PLAN_PER_FEATURE_LIMITS } from '@/lib/constants/plan-limits';
import { MAX_FAILED_AI_JOBS_PER_DAY } from '../../../convex/aiJobs';
import { resolveVoiceQuota } from '../../../convex/lib/voiceQuota';
import { makeConvexTest } from '../_convex-test-setup';

/** Unlimited accounts stop at three times the Elite plan per feature. */
const UNLIMITED_ACCOUNT_CEILING_MULTIPLIER = 3;

/**
 * Failed jobs cost money but never touch quota, so they get their
 * own per-user daily cap. Admin, tester and whitelisted accounts are
 * "unlimited" to the user but still stop at an internal ceiling.
 */

const BRIDGE_SECRET = 'ceiling-test-bridge';
const DAY_MS = 24 * 60 * 60 * 1000;

const extractJobArgs = {
  bridgeSecret: BRIDGE_SECRET,
  type: 'extractJob',
  systemPrompt: 'system',
  userMessage: 'payload',
  toolDefinition: '{"name":"submit","input_schema":{"type":"object"}}',
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  model: 'gpt-6-luna',
  maxTokens: 100,
  temperature: 0,
};

const RESUME_CEILING = ELITE_PLAN_PER_FEATURE_LIMITS.resumeBuilder * UNLIMITED_ACCOUNT_CEILING_MULTIPLIER;

type T = ReturnType<typeof makeConvexTest>;

async function insertFailedJobs(t: T, userId: Id<'users'>, count: number, createdAt: number, error: string) {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i += 1) {
      await ctx.db.insert('aiJobs', {
        userId,
        type: 'extractJob',
        status: 'failed',
        error,
        systemPrompt: '',
        userMessage: '',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-6-luna',
        maxTokens: 100,
        temperature: 0,
        createdAt,
      });
    }
  });
}

async function insertAssists(t: T, userId: Id<'users'>, count: number, createdAt: number) {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i += 1) {
      await ctx.db.insert('resumeAssists', { userId, target: 'summary', kind: 'improve', createdAt });
    }
  });
}

describe('daily cap on failed AI jobs', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('refuses a new job once the user reached the failed-job cap in the last 24 hours', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'failing@test.com' }));
    await insertFailedJobs(
      t,
      userId,
      MAX_FAILED_AI_JOBS_PER_DAY,
      Date.now() - 60_000,
      AI_JOB_ERRORS.malformedToolOutput,
    );

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, extractJobArgs),
    ).rejects.toThrow(/AI_FAILED_JOB_CAP/);
  });

  it('counts timed-out jobs toward the cap', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'timeouts@test.com' }));
    await insertFailedJobs(t, userId, MAX_FAILED_AI_JOBS_PER_DAY, Date.now() - 60_000, AI_JOB_ERRORS.timeout);

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, extractJobArgs),
    ).rejects.toThrow(/AI_FAILED_JOB_CAP/);
  });

  it('applies to admins, whose quota is unlimited', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin-failing@test.com', isAdmin: true }));
    await insertFailedJobs(t, userId, MAX_FAILED_AI_JOBS_PER_DAY, Date.now() - 60_000, AI_JOB_ERRORS.providerFailure);

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, extractJobArgs),
    ).rejects.toThrow(/AI_FAILED_JOB_CAP/);
  });

  it('ignores failures older than 24 hours and failures caused by the kill switch', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'recovered@test.com' }));
    await insertFailedJobs(t, userId, MAX_FAILED_AI_JOBS_PER_DAY, Date.now() - DAY_MS - 60_000, AI_JOB_ERRORS.timeout);
    await insertFailedJobs(t, userId, MAX_FAILED_AI_JOBS_PER_DAY, Date.now() - 60_000, AI_JOB_ERRORS.aiDisabled);
    await insertFailedJobs(t, userId, MAX_FAILED_AI_JOBS_PER_DAY - 1, Date.now() - 60_000, AI_JOB_ERRORS.timeout);

    const jobId = await t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, extractJobArgs);
    expect(jobId).toBeTruthy();
  });
});

describe('internal ceiling for unlimited accounts', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  const resumeJobArgs = { ...extractJobArgs, type: 'resumeBuilder' };

  it('stops an admin web job at 3x the Elite limit within the rolling window', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));
    await insertAssists(t, userId, RESUME_CEILING, Date.now() - 60_000);

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, resumeJobArgs),
    ).rejects.toThrow(/AI_USAGE_CEILING/);
  });

  it('lets the admin run again once the usage leaves the rolling window', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin-old@test.com', isAdmin: true }));
    await insertAssists(t, userId, RESUME_CEILING, Date.now() - UNLIMITED_ACCOUNT_WINDOW_MS - 60_000);

    const jobId = await t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, resumeJobArgs);
    expect(jobId).toBeTruthy();
  });

  it('stops a whitelisted account at the same ceiling', async () => {
    const t = makeConvexTest();
    const email = 'friend@test.com';
    const userId = await t.run(async (ctx) => {
      await ctx.db.insert('whitelistedEmails', { email, addedAt: Date.now() });
      return ctx.db.insert('users', { email });
    });
    await insertAssists(t, userId, RESUME_CEILING, Date.now() - 60_000);

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, resumeJobArgs),
    ).rejects.toThrow(/AI_USAGE_CEILING/);
  });

  it('stops a tester on the synchronous MCP path too', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'tester@test.com', isTester: true, testerActivatedAt: Date.now() - DAY_MS }),
    );
    await insertAssists(t, userId, RESUME_CEILING, Date.now() - 60_000);

    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.aiUsageReservations.reserve, {
        feature: 'resumeBuilder',
      }),
    ).rejects.toThrow(/AI_USAGE_CEILING/);
  });

  it('still lets an unlimited account under the ceiling run without a reservation', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin-mcp@test.com', isAdmin: true }));

    const reserved = await t
      .withIdentity({ subject: userId as string })
      .mutation(api.aiUsageReservations.reserve, { feature: 'resumeBuilder' });
    expect(reserved).toEqual({ reservationId: null, modelTier: 'sonnet' });
  });

  it('caps unlimited voice minutes at 3x the Elite minutes in the rolling window, unmetered calls included', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin-voice@test.com', isAdmin: true }));
    const ceilingSeconds = ELITE_PLAN_PER_FEATURE_LIMITS.mockInterview * UNLIMITED_ACCOUNT_CEILING_MULTIPLIER * 60;
    await t.run((ctx) =>
      ctx.db.insert('voiceInterviewSessions', {
        userId,
        status: 'ended',
        company: 'amazon',
        role: 'PM',
        interviewType: 'mixed',
        durationMinutes: 20,
        language: 'es',
        metered: false,
        reservedSeconds: ceilingSeconds - 600,
        usedSeconds: ceilingSeconds - 600,
        createdAt: Date.now() - DAY_MS,
      } as never),
    );

    const quota = await t.run((ctx) => resolveVoiceQuota(ctx.db, userId));

    // The UI still shows "unlimited"; the reservation is what the ceiling bounds.
    expect(quota.unlimited).toBe(true);
    expect(quota.remainingSeconds).toBe(600);
  });
});

describe('synchronous user-MCP calls', () => {
  const syncParams = {
    // A type with no persisted AI shape: these tests are about the cap and ledger.
    type: 'extractJob',
    systemPrompt: 'system',
    userMessage: JSON.stringify([{ type: 'text', text: 'job posting' }]),
    toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
    toolChoiceType: 'tool',
    toolChoiceName: 'submit',
    model: 'gpt-6-luna',
    maxTokens: 100,
    temperature: 0,
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function stubOpenAI(status: number) {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify(
            status === 200
              ? {
                  output: [{ type: 'function_call', name: 'submit', arguments: '{"ok":true}' }],
                  usage: { input_tokens: 1_000, output_tokens: 1_000 },
                }
              : { error: { type: 'server_error', message: 'boom' } },
          ),
          { status },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it("adds a sync call's spend to the user's ledger row", async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    stubOpenAI(200);
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'mcp@test.com' }));

    await t
      .withIdentity({ subject: `${userId}|mcp-user-session` })
      .action(internal.aiJob.runSync, { params: syncParams });

    const rows = await t.run((ctx) => ctx.db.query('aiSpendDaily').collect());
    expect(rows.find((row) => row.userId === userId)).toMatchObject({ jobs: 1, inputTokens: 1_000 });
  });

  it('counts failed sync calls toward the cap and then refuses before calling OpenAI', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', BRIDGE_SECRET);
    const fetchMock = stubOpenAI(500);
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'mcp-failing@test.com' }));
    const asUser = t.withIdentity({ subject: `${userId}|mcp-user-session` });

    for (let i = 0; i < MAX_FAILED_AI_JOBS_PER_DAY; i += 1) {
      await expect(asUser.action(internal.aiJob.runSync, { params: syncParams })).rejects.toThrow();
    }
    fetchMock.mockClear();

    await expect(asUser.action(internal.aiJob.runSync, { params: syncParams })).rejects.toThrow(/AI_FAILED_JOB_CAP/);
    expect(fetchMock).not.toHaveBeenCalled();
    // The web path sees the same failures.
    await expect(asUser.mutation(api.aiJobs.create, extractJobArgs)).rejects.toThrow(/AI_FAILED_JOB_CAP/);
  });
});
