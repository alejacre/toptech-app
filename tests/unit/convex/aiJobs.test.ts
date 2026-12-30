// @vitest-environment node
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';

const BRIDGE_SECRET = 'ai-job-test-bridge';
const createArgs = {
  type: 'cvRoast',
  systemPrompt: 'Trusted system prompt',
  userMessage: 'first payload',
  toolDefinition: '{"name":"submit_cv_analysis","input_schema":{"type":"object"}}',
  toolChoiceType: 'tool',
  toolChoiceName: 'submit_cv_analysis',
  model: 'claude-haiku-4-5-20251001',
  maxTokens: 4096,
  temperature: 0,
};

describe('aiJobs contracts', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  describe('active job per application', () => {
    it('narrows getLatestActive to the job created for one application', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'fit-resume@test.com' }));
      const [appA, appB, appC] = await t.run(async (ctx) =>
        Promise.all(
          ['A', 'B', 'C'].map((company) =>
            ctx.db.insert('jobApplications', {
              userId,
              company,
              role: 'Dev',
              status: 'saved',
              createdAt: 0,
              updatedAt: 0,
            } as never),
          ),
        ),
      );
      const insertFit = (jobApplicationId: Id<'jobApplications'>, createdAt: number) =>
        t.run((ctx) =>
          ctx.db.insert('aiJobs', {
            ...createArgs,
            userId,
            type: 'jobFit',
            status: 'processing',
            persistContext: { feature: 'jobFit', jobApplicationId },
            createdAt,
          }),
        );
      const jobA = await insertFit(appA, 1);
      const jobB = await insertFit(appB, 2);
      const asUser = t.withIdentity({ subject: userId as string });

      expect(await asUser.query(api.aiJobs.getLatestActive, { type: 'jobFit' })).toMatchObject({ jobId: jobB });
      expect(await asUser.query(api.aiJobs.getLatestActive, { type: 'jobFit', jobApplicationId: appA })).toMatchObject({
        jobId: jobA,
      });
      expect(await asUser.query(api.aiJobs.getLatestActive, { type: 'jobFit', jobApplicationId: appC })).toBeNull();
    });
  });

  describe('salary resume context', () => {
    it('returns the structured salary snapshot from active and status queries', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'salary-resume@test.com' }));
      const salaryContext = {
        role: 'Staff Engineer',
        companyOrSector: 'SaaS',
        location: 'London',
        yearsExperience: '12',
        level: 'staff',
        workMode: 'hybrid',
        countryCode: 'GB' as const,
        currencyCode: 'GBP' as const,
        payPeriod: 'monthly' as const,
        currentSalary: 9_000,
        locale: 'en' as const,
      };
      const jobId = await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'salary',
          status: 'processing',
          systemPrompt: 'system',
          userMessage: '[]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          toolChoiceName: 'submit_salary_analysis',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          salaryContext,
          createdAt: Date.now(),
        }),
      );
      const asUser = t.withIdentity({ subject: userId as string });

      const active = await asUser.query(api.aiJobs.getLatestActive, { type: 'salary' });
      const status = await asUser.query(api.aiJobs.getStatus, { jobId });

      expect(active).toMatchObject({ jobId, salaryContext });
      expect(status).toMatchObject({ status: 'processing', salaryContext });
    });

    it('keeps historical jobs without a salary snapshot readable', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'legacy-job@test.com' }));
      const jobId = await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'salary',
          status: 'completed',
          systemPrompt: 'system',
          userMessage: '[]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          result: { baseRange: { low: 1, median: 2, high: 3 } },
          modelUsed: 'claude-haiku-4-5-20251001',
          createdAt: Date.now(),
          completedAt: Date.now(),
        }),
      );

      const status = await t.withIdentity({ subject: userId as string }).query(api.aiJobs.getStatus, { jobId });

      expect(status?.status).toBe('completed');
      expect(status?.salaryContext).toBeUndefined();
    });
  });

  describe('asynchronous user-MCP handoff', () => {
    it('returns private MCP context only to the matching OAuth user', async () => {
      const t = makeConvexTest();
      const { ownerId, otherId } = await t.run(async (ctx) => ({
        ownerId: await ctx.db.insert('users', { email: 'mcp-owner@test.com' }),
        otherId: await ctx.db.insert('users', { email: 'mcp-other@test.com' }),
      }));
      const mcpContext = JSON.stringify({
        version: 1,
        feature: 'cvRoast',
        cvContent: 'Synthetic CV',
        brutalityLevel: 'savage',
      });
      const jobId = await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId: ownerId,
          type: 'cvRoast',
          status: 'completed',
          systemPrompt: 'system',
          userMessage: '[]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          result: { overallScore: 70 },
          modelUsed: 'claude-haiku-4-5-20251001',
          mcpContext,
          createdAt: Date.now(),
          completedAt: Date.now(),
        }),
      );

      await expect(t.query(internal.aiJobs.getMcpJob, { jobId, userId: otherId })).resolves.toBeNull();
      await expect(t.query(internal.aiJobs.getMcpJob, { jobId, userId: ownerId })).resolves.toMatchObject({
        status: 'completed',
        type: 'cvRoast',
        mcpContext,
      });
      const publicStatus = await t.withIdentity({ subject: ownerId as string }).query(api.aiJobs.getStatus, { jobId });
      expect(publicStatus).not.toHaveProperty('mcpContext');
    });

    it('exposes job timestamps to the owner without leaking prompts or MCP context', async () => {
      const t = makeConvexTest();
      const ownerId = await t.run((ctx) => ctx.db.insert('users', { email: 'status-owner@test.com' }));
      const createdAt = 1_700_000_000_000;
      const completedAt = createdAt + 42_000;
      const jobId = await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId: ownerId,
          type: 'salary',
          status: 'completed',
          systemPrompt: 'secret system prompt',
          userMessage: '[{"type":"text","text":"secret user payload"}]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'gpt-5-mini',
          maxTokens: 100,
          temperature: 0,
          result: { baseRange: { low: 1, median: 2, high: 3 } },
          modelUsed: 'gpt-5-mini',
          mcpContext: '{"version":1,"feature":"salary"}',
          createdAt,
          completedAt,
        }),
      );

      const publicStatus = await t.withIdentity({ subject: ownerId as string }).query(api.aiJobs.getStatus, { jobId });
      expect(publicStatus).toMatchObject({ status: 'completed', type: 'salary', createdAt, completedAt });
      for (const hidden of ['mcpContext', 'systemPrompt', 'userMessage', 'toolDefinition']) {
        expect(publicStatus).not.toHaveProperty(hidden);
      }
    });

    it('finalizes a terminal MCP job exactly once', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'mcp-finalize@test.com' }));
      const jobId = await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'cvRoast',
          status: 'completed',
          systemPrompt: 'system',
          userMessage: '[]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          result: { overallScore: 70 },
          modelUsed: 'claude-haiku-4-5-20251001',
          mcpContext: '{"version":1,"feature":"cvRoast"}',
          createdAt: Date.now(),
          completedAt: Date.now(),
        }),
      );

      await expect(t.mutation(internal.aiJobs.finalizeMcpJob, { jobId, userId, resultId: 'roast_1' })).resolves.toBe(
        true,
      );
      await expect(t.mutation(internal.aiJobs.finalizeMcpJob, { jobId, userId, resultId: 'roast_2' })).resolves.toBe(
        false,
      );

      const job = await t.run((ctx) => ctx.db.get(jobId));
      expect(job).toMatchObject({ mcpResultId: 'roast_1' });
      expect(job?.mcpFinalizedAt).toEqual(expect.any(Number));
    });
  });

  describe('MCP onboarding profile handoff', () => {
    const profile = {
      summary: 'Data engineer, six years',
      structuredProfile: { sector: 'Tech', keySkills: ['SQL'], onboardingMode: 'quick' },
      rawResponses: [{ question: 'q1', response: 'SQL every day', responseMethod: 'text' }],
    };

    async function seedProfileJob(t: ReturnType<typeof makeConvexTest>, over: Partial<Doc<'aiJobs'>> = {}) {
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: `onboarding-${Math.random()}@test.com` }));
      const jobId = await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'onboardingProfile',
          status: 'completed',
          systemPrompt: 'system',
          userMessage: '[]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          result: { summary: 'x' },
          mcpContext: '{"version":1,"feature":"onboardingProfile"}',
          createdAt: Date.now(),
          completedAt: Date.now(),
          ...over,
        }),
      );
      return { userId, jobId };
    }

    it('saves the profile, finalizes the job and clears the draft in one step, only for the first caller', async () => {
      const t = makeConvexTest();
      const { userId, jobId } = await seedProfileJob(t);
      await t.run((ctx) =>
        ctx.db.insert('onboardingDrafts', {
          userId,
          mode: 'quick',
          step: 'quickMode',
          quickModeAnswers: {},
          aspirationAnswers: {},
          currentQuickIndex: 0,
          currentAspirationIndex: 0,
          updatedAt: Date.now(),
        }),
      );

      const first = await t.mutation(internal.aiJobs.finalizeMcpOnboardingProfile, { jobId, userId, ...profile });
      const second = await t.mutation(internal.aiJobs.finalizeMcpOnboardingProfile, {
        jobId,
        userId,
        ...profile,
        summary: 'A later poll must not overwrite',
      });

      expect(first).toEqual({ profileId: expect.any(String), saved: true });
      expect(second).toEqual({ profileId: first!.profileId, saved: false });
      const [profiles, job, drafts] = await t.run(async (ctx) => [
        await ctx.db.query('userProfiles').collect(),
        await ctx.db.get(jobId),
        await ctx.db.query('onboardingDrafts').collect(),
      ]);
      expect(profiles).toHaveLength(1);
      expect(profiles[0]).toMatchObject({ userId, summary: 'Data engineer, six years' });
      expect(job).toMatchObject({ mcpResultId: first!.profileId, payloadRetentionState: 'scheduled' });
      expect(job?.mcpFinalizedAt).toEqual(expect.any(Number));
      expect(drafts).toHaveLength(0);
    });

    it("refuses another user's job, a job of another type and one still running", async () => {
      const t = makeConvexTest();
      const { jobId } = await seedProfileJob(t);
      const intruder = await t.run((ctx) => ctx.db.insert('users', { email: 'intruder@test.com' }));
      const roast = await seedProfileJob(t, { type: 'cvRoast' });
      const running = await seedProfileJob(t, { status: 'processing', result: undefined });

      for (const args of [
        { jobId, userId: intruder },
        { jobId: roast.jobId, userId: roast.userId },
        { jobId: running.jobId, userId: running.userId },
      ]) {
        await expect(t.mutation(internal.aiJobs.finalizeMcpOnboardingProfile, { ...args, ...profile })).resolves.toBe(
          null,
        );
      }
      expect(await t.run((ctx) => ctx.db.query('userProfiles').collect())).toHaveLength(0);
    });
  });

  describe('server bridge and concurrent quota', () => {
    it('rejects direct public creation without the server bridge secret', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'direct-call@example.com' }));

      await expect(
        t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, createArgs),
      ).rejects.toThrow(/Unauthorized server-bridge call/);
    });

    it('deduplicates an identical active payload before checking reserved capacity', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'dedup@example.com' }));
      const asUser = t.withIdentity({ subject: userId as string });
      const args = { bridgeSecret: BRIDGE_SECRET, ...createArgs };

      const first = await asUser.mutation(api.aiJobs.create, args);
      const retry = await asUser.mutation(api.aiJobs.create, args);

      expect(retry).toBe(first);
      const jobs = await t.run((ctx) => ctx.db.query('aiJobs').collect());
      expect(jobs).toHaveLength(1);
    });

    it('rejects a second distinct active job beyond the remaining allowance', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'quota-race@example.com' }));
      const asUser = t.withIdentity({ subject: userId as string });

      await asUser.mutation(api.aiJobs.create, {
        bridgeSecret: BRIDGE_SECRET,
        ...createArgs,
      });

      await expect(
        asUser.mutation(api.aiJobs.create, {
          bridgeSecret: BRIDGE_SECRET,
          ...createArgs,
          userMessage: 'second distinct payload',
        }),
      ).rejects.toThrow(/límite/);

      const jobs = await t.run((ctx) => ctx.db.query('aiJobs').collect());
      expect(jobs).toHaveLength(1);
    });

    it.each([
      ['maxTokens above the cap', { maxTokens: 250_000 }, /Invalid maxTokens/],
      ['a temperature above 1', { temperature: 1.5 }, /Invalid temperature/],
      ['a NaN temperature', { temperature: Number.NaN }, /Invalid temperature/],
      ['a free tool choice', { toolChoiceType: 'auto' }, /Invalid toolChoiceType/],
      // Neither a quota feature nor a no-quota sub-step: admitting it would run AI with no quota.
      ['an unknown job type', { type: 'notAFeature' }, /Unknown job type: notAFeature/],
      // A plan feature but no job type: its quota counts voice minutes, not uses.
      ['the minutes-metered mock interview', { type: 'mockInterview' }, /Unknown job type: mockInterview/],
      ['a self map recompute without its map', { type: 'selfMappingRefine' }, /require their self map/],
    ])('rejects %s even through the bridge and stores no job', async (_case, override, error) => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'bounds@example.com' }));

      await expect(
        t.withIdentity({ subject: userId as string }).mutation(api.aiJobs.create, {
          bridgeSecret: BRIDGE_SECRET,
          ...createArgs,
          ...override,
        }),
      ).rejects.toThrow(error);
      expect(await t.run((ctx) => ctx.db.query('aiJobs').collect())).toEqual([]);
    });
  });

  describe('job start', () => {
    async function pendingJob(t: ReturnType<typeof makeConvexTest>) {
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'start@test.com' }));
      return t.run((ctx) =>
        ctx.db.insert('aiJobs', { ...createArgs, userId, status: 'pending', createdAt: Date.now() }),
      );
    }

    it('starts a pending job once', async () => {
      const t = makeConvexTest();
      const jobId = await pendingJob(t);
      expect(await t.mutation(internal.aiJobs.updateStatus, { jobId, status: 'processing' })).toBe(true);
      expect(await t.mutation(internal.aiJobs.updateStatus, { jobId, status: 'processing' })).toBe(false);
      expect((await t.run((ctx) => ctx.db.get(jobId)))?.status).toBe('processing');
    });

    it('never writes a terminal state, which only completeJob, failJob and the watchdog do', async () => {
      const t = makeConvexTest();
      const jobId = await pendingJob(t);
      for (const status of ['completed', 'failed'] as const) {
        await expect(t.mutation(internal.aiJobs.updateStatus, { jobId, status })).rejects.toThrow(/only starts/);
      }
      expect((await t.run((ctx) => ctx.db.get(jobId)))?.status).toBe('pending');
    });
  });

  describe('sensitive AI job payload retention', () => {
    const NOW = Date.UTC(2026, 7, 31, 12, 0, 0);
    const DAY_MS = 24 * 60 * 60 * 1000;
    const THIRTY_DAYS_MS = 30 * DAY_MS;
    type RetentionOverrides = Partial<Omit<Doc<'aiJobs'>, '_id' | '_creationTime' | 'userId'>>;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function seedRetentionUser(t: ReturnType<typeof makeConvexTest>) {
      return t.run((ctx) => ctx.db.insert('users', { email: 'retention@example.com' }));
    }

    function insertRetentionJob(
      t: ReturnType<typeof makeConvexTest>,
      userId: Id<'users'>,
      overrides: RetentionOverrides = {},
    ) {
      const terminalAt = overrides.completedAt ?? NOW - 31 * DAY_MS;
      return t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'cvRoast',
          status: 'completed',
          systemPrompt: 'System prompt containing CV facts',
          userMessage: '[{"type":"text","text":"Full synthetic CV"}]',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          result: { sixSecondVerdict: 'Synthetic durable result' },
          modelUsed: 'claude-haiku-4-5-20251001',
          createdAt: terminalAt - 1000,
          completedAt: terminalAt,
          ...overrides,
        }),
      );
    }

    it('records a terminal timestamp and schedules retention when a job fails', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const jobId = await insertRetentionJob(t, userId, {
        status: 'processing',
        completedAt: undefined,
        payloadRetentionState: 'active',
        result: undefined,
      });

      await t.mutation(internal.aiJobs.failJob, {
        jobId,
        error: 'Synthetic failure',
        errorDetail: 'attempt 1: UnsavableOutputError: missing strengths',
      });

      const job = await t.run((ctx) => ctx.db.get(jobId));
      expect(job).toMatchObject({
        status: 'failed',
        error: 'Synthetic failure',
        errorDetail: 'attempt 1: UnsavableOutputError: missing strengths',
        completedAt: NOW,
        payloadRetentionState: 'scheduled',
        payloadRetentionAt: NOW + THIRTY_DAYS_MS,
      });
      expect(job?.systemPrompt).toContain('CV facts');
      expect(job?.userMessage).toContain('Full synthetic CV');
    });

    it('scrubs finalized MCP duplication after 30 days and keeps durable diagnostics and the result pointer', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const terminalAt = NOW - 40 * DAY_MS;
      const jobId = await insertRetentionJob(t, userId, {
        completedAt: terminalAt,
        createdAt: terminalAt - 1000,
        mcpContext: '{"version":1,"cvContent":"Full synthetic CV"}',
        mcpResultId: 'durable-record-id',
        mcpFinalizedAt: NOW - 31 * DAY_MS,
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(1);

      const job = await t.run((ctx) => ctx.db.get(jobId));
      expect(job).toMatchObject({
        status: 'completed',
        modelUsed: 'claude-haiku-4-5-20251001',
        completedAt: terminalAt,
        mcpResultId: 'durable-record-id',
        payloadRetentionState: 'complete',
      });
      expect(job?.systemPrompt).toBe('');
      expect(job?.userMessage).toBe('');
      expect(job?.mcpContext).toBeUndefined();
      expect(job?.result).toBeUndefined();
      expect(job?.mcpFinalizedAt).toBeUndefined();

      await expect(t.query(internal.aiJobs.getMcpJob, { jobId, userId })).resolves.toBeNull();
      await expect(
        t.mutation(internal.aiJobs.finalizeMcpJob, { jobId, userId, resultId: 'durable-record-id' }),
      ).resolves.toBe(false);
    });

    it('expires completed and failed MCP jobs that were never finalized after 30 days', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const terminalAt = NOW - 31 * DAY_MS;
      const completedId = await insertRetentionJob(t, userId, {
        completedAt: terminalAt,
        mcpContext: '{"cvContent":"Completed CV"}',
      });
      const failedId = await insertRetentionJob(t, userId, {
        status: 'failed',
        error: 'Model timeout',
        completedAt: terminalAt,
        mcpContext: '{"cvContent":"Failed CV"}',
        result: undefined,
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(2);

      for (const jobId of [completedId, failedId]) {
        const job = await t.run((ctx) => ctx.db.get(jobId));
        expect(job).toMatchObject({ payloadRetentionState: 'complete', completedAt: terminalAt });
        expect(job?.systemPrompt).toBe('');
        expect(job?.userMessage).toBe('');
        expect(job?.mcpContext).toBeUndefined();
        expect(job?.result).toBeUndefined();
      }
      expect((await t.run((ctx) => ctx.db.get(failedId)))?.error).toBe('Model timeout');
    });

    it('keeps recent terminal payloads intact and schedules their first cleanup', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const terminalAt = NOW - 29 * DAY_MS;
      const jobId = await insertRetentionJob(t, userId, {
        completedAt: terminalAt,
        mcpContext: '{"cvContent":"Recent CV"}',
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(0);

      const job = await t.run((ctx) => ctx.db.get(jobId));
      expect(job).toMatchObject({
        systemPrompt: 'System prompt containing CV facts',
        userMessage: '[{"type":"text","text":"Full synthetic CV"}]',
        mcpContext: '{"cvContent":"Recent CV"}',
        result: { sixSecondVerdict: 'Synthetic durable result' },
        payloadRetentionState: 'scheduled',
        payloadRetentionAt: terminalAt + THIRTY_DAYS_MS,
      });
    });

    it('never scrubs pending or processing jobs, regardless of age', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const oldCreatedAt = NOW - 200 * DAY_MS;
      const pendingId = await insertRetentionJob(t, userId, {
        status: 'pending',
        createdAt: oldCreatedAt,
        completedAt: undefined,
        mcpContext: '{"cvContent":"Pending CV"}',
      });
      const processingId = await insertRetentionJob(t, userId, {
        status: 'processing',
        createdAt: oldCreatedAt,
        completedAt: undefined,
        mcpContext: '{"cvContent":"Processing CV"}',
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(0);

      for (const jobId of [pendingId, processingId]) {
        const job = await t.run((ctx) => ctx.db.get(jobId));
        expect(job).toMatchObject({
          systemPrompt: 'System prompt containing CV facts',
          userMessage: '[{"type":"text","text":"Full synthetic CV"}]',
          result: { sixSecondVerdict: 'Synthetic durable result' },
          payloadRetentionState: 'active',
        });
        expect(job?.mcpContext).toBeDefined();
      }
    });

    it('retains an unfinalized terminal MCP payload at 30 days and scrubs it one millisecond later', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const unfinalizedBoundaryId = await insertRetentionJob(t, userId, {
        completedAt: NOW - THIRTY_DAYS_MS,
        mcpContext: '{"cvContent":"Boundary CV"}',
      });
      const unfinalizedExpiredId = await insertRetentionJob(t, userId, {
        completedAt: NOW - THIRTY_DAYS_MS - 1,
        mcpContext: '{"cvContent":"Just-expired CV"}',
      });
      const recentFinalizationId = await insertRetentionJob(t, userId, {
        completedAt: NOW - 60 * DAY_MS,
        mcpContext: '{"cvContent":"Recently finalized CV"}',
        mcpResultId: 'recent-durable-id',
        mcpFinalizedAt: NOW - 29 * DAY_MS,
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(2);

      const unfinalizedBoundary = await t.run((ctx) => ctx.db.get(unfinalizedBoundaryId));
      expect(unfinalizedBoundary?.systemPrompt).toContain('CV facts');
      expect(unfinalizedBoundary?.userMessage).toContain('Full synthetic CV');
      expect(unfinalizedBoundary?.mcpContext).toContain('Boundary CV');
      expect(unfinalizedBoundary?.result).toBeDefined();

      const unfinalizedExpired = await t.run((ctx) => ctx.db.get(unfinalizedExpiredId));
      expect(unfinalizedExpired?.systemPrompt).toBe('');
      expect(unfinalizedExpired?.userMessage).toBe('');
      expect(unfinalizedExpired?.mcpContext).toBeUndefined();
      expect(unfinalizedExpired?.result).toBeUndefined();

      const recentFinalization = await t.run((ctx) => ctx.db.get(recentFinalizationId));
      expect(recentFinalization?.systemPrompt).toBe('');
      expect(recentFinalization?.mcpContext).toContain('Recently finalized CV');
      expect(recentFinalization?.result).toBeDefined();
      expect(recentFinalization?.mcpFinalizedAt).toBe(NOW - 29 * DAY_MS);
    });

    it('preserves non-MCP results while removing duplicated terminal prompts', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const result = { userFacing: 'Durable web result' };
      const jobId = await insertRetentionJob(t, userId, {
        completedAt: NOW - 31 * DAY_MS,
        result,
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(1);

      const job = await t.run((ctx) => ctx.db.get(jobId));
      expect(job?.systemPrompt).toBe('');
      expect(job?.userMessage).toBe('');
      expect(job?.result).toEqual(result);
      expect(job?.payloadRetentionState).toBe('complete');
    });

    it('chains bounded ten-job pages until the full due backlog is drained', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const jobIds: Id<'aiJobs'>[] = [];
      for (let i = 0; i < 12; i++) {
        jobIds.push(
          await insertRetentionJob(t, userId, {
            completedAt: NOW - 31 * DAY_MS,
            mcpContext: `{"cvContent":"Paged CV ${i}"}`,
            payloadRetentionState: 'scheduled',
            payloadRetentionAt: NOW - 1,
          }),
        );
      }

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(10);
      const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
      expect(scheduled).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'aiJobs:cleanupFinalizedMcpContext',
            state: { kind: 'pending' },
          }),
        ]),
      );

      await t.finishAllScheduledFunctions(() => vi.runAllTimers());

      const jobs = await Promise.all(jobIds.map((jobId) => t.run((ctx) => ctx.db.get(jobId))));
      expect(jobs).toHaveLength(12);
      for (const job of jobs) {
        expect(job?.payloadRetentionState).toBe('complete');
        expect(job?.systemPrompt).toBe('');
        expect(job?.mcpContext).toBeUndefined();
      }
    });

    it('is idempotent after a row reaches complete retention state', async () => {
      const t = makeConvexTest();
      const userId = await seedRetentionUser(t);
      const jobId = await insertRetentionJob(t, userId, {
        completedAt: NOW - 31 * DAY_MS,
        mcpContext: '{"cvContent":"One-time CV"}',
      });

      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(1);
      const once = await t.run((ctx) => ctx.db.get(jobId));
      expect(await t.mutation(internal.aiJobs.cleanupFinalizedMcpContext, {})).toBe(0);
      const twice = await t.run((ctx) => ctx.db.get(jobId));
      expect(twice).toEqual(once);
    });
  });
});

describe('aiJobs.updateStatus', () => {
  async function seedJob(t: ReturnType<typeof makeConvexTest>, status: Doc<'aiJobs'>['status']) {
    return t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: `status-${status}@example.com` });
      return ctx.db.insert('aiJobs', {
        userId,
        type: 'cvRoast',
        status,
        systemPrompt: 'system',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'claude-haiku-4-5-20251001',
        maxTokens: 100,
        temperature: 0,
        createdAt: Date.now(),
        ...(status === 'failed' && { error: AI_JOB_ERRORS.timeout, completedAt: Date.now() }),
      });
    });
  }

  it('starts processing a pending job', async () => {
    const t = makeConvexTest();
    const jobId = await seedJob(t, 'pending');

    expect(await t.mutation(internal.aiJobs.updateStatus, { jobId, status: 'processing' })).toBe(true);
    expect((await t.run((ctx) => ctx.db.get(jobId)))?.status).toBe('processing');
  });

  it.each(['failed', 'processing', 'completed'] as const)('never moves a %s job back to processing', async (status) => {
    const t = makeConvexTest();
    const jobId = await seedJob(t, status);

    expect(await t.mutation(internal.aiJobs.updateStatus, { jobId, status: 'processing' })).toBe(false);
    expect((await t.run((ctx) => ctx.db.get(jobId)))?.status).toBe(status);
  });
});

describe('aiJobs.failStuckJobs', () => {
  it('fails only pending and processing jobs older than the timeout', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'stuck-jobs@test.com' });
      const job = (status: 'pending' | 'processing' | 'completed', ageMs: number) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'cvRoast',
          status,
          systemPrompt: 'system',
          userMessage: 'user',
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          toolChoiceName: 'submit_cv_analysis',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          createdAt: now - ageMs,
        });
      return {
        stuckPending: await job('pending', 9 * 60_000),
        stuckProcessing: await job('processing', 60 * 60_000),
        freshPending: await job('pending', 60_000),
        freshProcessing: await job('processing', 7 * 60_000),
        oldCompleted: await job('completed', 60 * 60_000),
      };
    });

    expect(await t.mutation(internal.aiJobs.failStuckJobs, {})).toEqual({ failedJobs: 2 });

    const rows = await t.run(async (ctx) =>
      Object.fromEntries(
        await Promise.all(Object.entries(ids).map(async ([key, id]) => [key, await ctx.db.get(id)] as const)),
      ),
    );
    expect(rows.stuckPending).toMatchObject({ status: 'failed', error: AI_JOB_ERRORS.timeout });
    expect(rows.stuckProcessing).toMatchObject({ status: 'failed', error: AI_JOB_ERRORS.timeout });
    expect(rows.freshPending?.status).toBe('pending');
    expect(rows.freshProcessing?.status).toBe('processing');
    expect(rows.oldCompleted?.status).toBe('completed');
  });
});
