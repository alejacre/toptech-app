// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import type { AiJobPersistContext } from '../../../convex/lib/aiJobPersistContext';
import { makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';
import { salaryAnalysis } from '../../fixtures/ai-output/feature-rows';

const BRIDGE_SECRET = 'persistence-test-bridge';

const cvAnalysis = {
  atsScore: { score: 70, keywordsFound: ['SQL'], keywordsMissing: [], formatIssues: [] },
  overallScore: 70,
  percentile: 'competitive',
  sixSecondVerdict: 'Clear',
  sections: [{ name: 'Experience', score: 70, verdict: 'Relevant' }],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'Solid',
};

const salaryContext = {
  role: 'Engineer',
  companyOrSector: 'Technology',
  location: 'Madrid',
  yearsExperience: '4',
  level: 'senior',
  workMode: 'hybrid',
  countryCode: 'ES' as const,
  currencyCode: 'EUR' as const,
  payPeriod: 'annual' as const,
  locale: 'es' as const,
};

// Raw LinkedIn tool output: headline rewrites are objects until prepared.
const linkedinRaw = {
  overallScore: 70,
  sevenSecondVerdict: 'Clear',
  subscores: { firstImpression: 70, recruiterAppeal: 70, keywordOptimization: 70 },
  sections: [],
  keywordAnalysis: { found: ['python'], missing: [], tip: 'Add keywords' },
  quickWins: [],
  rewrites: { headlines: [{ text: 'Data engineer', focus: 'role' }] },
};

const mockInterviewAnalysis = {
  overallScore: 80,
  verdict: 'Clear',
  questions: [{ question: 'Tell me about yourself', score: 80, summary: 'Clear', missing: [] }],
  strengths: ['Structure'],
  gaps: [{ point: 'No numbers', quote: 'I led the launch' }],
  weakestAnswer: { question: 'Q', original: 'I led the launch', improved: 'Better', why: 'Numbers' },
  nextSteps: [{ action: 'Practise again', tool: 'practice' }],
};

const voiceTranscript = [
  { speaker: 'interviewer' as const, text: 'Tell me about yourself.' },
  { speaker: 'candidate' as const, text: 'I led the launch of a payments app.' },
];

const coverLetter = { letter: 'Dear team', keyMatches: ['SQL'], suggestions: [] };

const jobFit = {
  overallScore: 140,
  recommendation: 'apply',
  recommendationReasoning: 'Strong match',
  dimensions: [
    { key: 'skills', score: 88.6, reasoning: 'Covers the stack' },
    { key: 'compensation_fit', score: -1, reasoning: 'No data' },
  ],
  gaps: ['a', 'b', 'c', 'd', 'e', 'f'],
  strengths: [],
};

type Seed = {
  userId: Id<'users'>;
  jobApplicationId: Id<'jobApplications'>;
  voiceSessionId: Id<'voiceInterviewSessions'>;
};

interface Case {
  table: 'cvRoasts' | 'salaryAnalyses' | 'linkedinReviews' | 'mockInterviews' | 'coverLetters' | 'jobFitResults';
  result: Record<string, unknown>;
  context: (seed: Seed) => AiJobPersistContext;
  extra?: Partial<Doc<'aiJobs'>>;
  expected: (seed: Seed) => Record<string, unknown>;
}

const CASES: Record<string, Case> = {
  cvRoast: {
    table: 'cvRoasts',
    result: cvAnalysis,
    context: ({ jobApplicationId }) => ({
      feature: 'cvRoast',
      cvContent: 'Synthetic CV',
      brutalityLevel: 'brutal',
      targetRole: 'Data Engineer',
      jobApplicationId,
      locale: 'en',
    }),
    expected: ({ jobApplicationId }) => ({
      cvContent: 'Synthetic CV',
      targetRole: 'Data Engineer',
      jobApplicationId,
      analysis: cvAnalysis,
    }),
  },
  salary: {
    table: 'salaryAnalyses',
    result: salaryAnalysis,
    context: ({ jobApplicationId }) => ({ feature: 'salary', jobApplicationId }),
    extra: { salaryContext },
    expected: ({ jobApplicationId }) => ({
      formData: salaryContext,
      jobApplicationId,
      analysis: salaryAnalysis,
    }),
  },
  linkedin: {
    table: 'linkedinReviews',
    result: linkedinRaw,
    context: () => ({
      feature: 'linkedin',
      targetRole: 'Data Engineer',
      hasImages: false,
      profileText: 'Python python and more python',
    }),
    expected: () => ({
      profileData: { hasPhoto: false, hasBanner: false, targetRole: 'Data Engineer' },
      analysis: expect.objectContaining({
        headlineSuggestions: ['Data engineer'],
        rewrites: expect.objectContaining({ headlines: ['Data engineer'] }),
        keywordDensity: expect.objectContaining({
          roleKeywords: [expect.objectContaining({ keyword: 'python', count: 3 })],
        }),
      }),
    }),
  },
  mockInterviewVoice: {
    table: 'mockInterviews',
    result: mockInterviewAnalysis,
    context: ({ jobApplicationId, voiceSessionId }) => ({
      feature: 'mockInterviewVoice',
      voiceSessionId,
      jobApplicationId,
      locale: 'it',
    }),
    expected: ({ jobApplicationId, voiceSessionId }) => ({
      company: 'amazon',
      format: 'voice',
      role: 'Product Manager',
      voiceSessionId,
      transcript: voiceTranscript,
      durationSeconds: 300,
      jobApplicationId,
      analysis: mockInterviewAnalysis,
    }),
  },
  coverLetter: {
    table: 'coverLetters',
    result: coverLetter,
    context: ({ jobApplicationId }) => ({
      feature: 'coverLetter',
      company: 'Acme',
      role: 'Engineer',
      tone: 'concise',
      locale: 'fr',
      jobApplicationId,
    }),
    expected: ({ jobApplicationId }) => ({ company: 'Acme', letter: 'Dear team', jobApplicationId }),
  },
  jobFit: {
    table: 'jobFitResults',
    result: jobFit,
    context: ({ jobApplicationId }) => ({ feature: 'jobFit', jobApplicationId }),
    expected: ({ jobApplicationId }) => ({
      jobApplicationId,
      overallScore: 100,
      dimensions: [
        { key: 'skills', score: 89, reasoning: 'Covers the stack' },
        { key: 'compensation_fit', score: -1, reasoning: 'No data' },
      ],
      gaps: ['a', 'b', 'c', 'd', 'e'],
    }),
  },
};

async function seed(t: ConvexTestHarness, email = 'persist@test.com'): Promise<Seed> {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email });
    const now = Date.now();
    const jobApplicationId = await ctx.db.insert('jobApplications', {
      userId,
      company: 'Acme',
      role: 'Engineer',
      jobDescription: 'Build data pipelines',
      status: 'saved',
      createdAt: now,
      updatedAt: now,
    });
    const voiceSessionId = await ctx.db.insert('voiceInterviewSessions', {
      userId,
      status: 'ended',
      company: 'amazon',
      role: 'Product Manager',
      interviewType: 'mixed',
      durationMinutes: 15,
      language: 'es',
      metered: true,
      reservedSeconds: 1020,
      usedSeconds: 300,
      createdAt: now,
      transcript: voiceTranscript,
    });
    return { userId, jobApplicationId, voiceSessionId };
  });
}

async function insertProcessingJob(
  t: ConvexTestHarness,
  userId: Id<'users'>,
  type: string,
  persistContext: AiJobPersistContext,
  extra: Partial<Doc<'aiJobs'>> = {},
): Promise<Id<'aiJobs'>> {
  return await t.run((ctx) =>
    ctx.db.insert('aiJobs', {
      userId,
      type,
      status: 'processing',
      systemPrompt: 'system',
      userMessage: '[]',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'gpt-5-mini',
      maxTokens: 100,
      temperature: 0,
      persistContext,
      createdAt: Date.now(),
      ...extra,
    }),
  );
}

describe('completeJob persists the feature row from the job result', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.unstubAllGlobals();
  });

  it.each(Object.entries(CASES))('%s: inserts one row, links it to the job and drops the context', async (type, c) => {
    const t = makeConvexTest();
    const ids = await seed(t);
    const jobId = await insertProcessingJob(t, ids.userId, type, c.context(ids), c.extra);

    await t.mutation(internal.aiJobs.completeJob, { jobId, result: c.result, modelUsed: 'gpt-5-mini' });
    // A second terminal write (a late processJob or the watchdog) is a no-op.
    await t.mutation(internal.aiJobs.completeJob, { jobId, result: c.result, modelUsed: 'gpt-5-mini' });

    const rows = await t.run((ctx) => ctx.db.query(c.table).collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: ids.userId, aiJobId: jobId, model: 'gpt-5-mini', ...c.expected(ids) });

    const job = await t.run((ctx) => ctx.db.get(jobId));
    expect(job?.resultId).toBe(rows[0]._id);
    expect(job?.persistContext).toBeUndefined();
    const status = await t.withIdentity({ subject: ids.userId }).query(api.aiJobs.getStatus, { jobId });
    expect(status?.resultId).toBe(rows[0]._id);
  });

  it('spends the quota slot even though no client ever saves', async () => {
    const t = makeConvexTest();
    const { userId } = await seed(t);
    const asUser = t.withIdentity({ subject: userId });
    const jobId = await insertProcessingJob(t, userId, 'cvRoast', {
      feature: 'cvRoast',
      cvContent: 'Synthetic CV',
      brutalityLevel: 'brutal',
    });
    await t.mutation(internal.aiJobs.completeJob, { jobId, result: cvAnalysis, modelUsed: 'gpt-5-mini' });

    // Free plan: one lifetime CV roast, now used by the completed job.
    await expect(
      asUser.mutation(api.aiJobs.create, {
        bridgeSecret: BRIDGE_SECRET,
        type: 'cvRoast',
        systemPrompt: 'system',
        userMessage: '[{"type":"text","text":"second"}]',
        toolDefinition: '{"name":"submit_cv_analysis"}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 100,
        temperature: 0,
      }),
    ).rejects.toThrow();
  });

  it('analyses a finished call once and links the row back to the call', async () => {
    const t = makeConvexTest();
    const ids = await seed(t);
    const asUser = t.withIdentity({ subject: ids.userId });
    const create = (answer: string) =>
      asUser.mutation(api.aiJobs.create, {
        bridgeSecret: BRIDGE_SECRET,
        type: 'mockInterviewVoice',
        systemPrompt: 'system',
        userMessage: JSON.stringify([{ type: 'text', text: answer }]),
        toolDefinition: '{"name":"submit_voice_interview_analysis"}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 100,
        temperature: 0,
        persistContext: CASES.mockInterviewVoice.context(ids),
      });

    const jobId = await create('first');
    expect((await t.run((ctx) => ctx.db.get(ids.voiceSessionId)))?.analysisJobId).toBe(jobId);
    // A retried identical request gets the running job; a different one while it runs is refused.
    expect(await create('first')).toBe(jobId);
    await expect(create('second')).rejects.toThrow('already running');
    await t.run((ctx) => ctx.db.patch(jobId, { status: 'processing' }));
    await t.mutation(internal.aiJobs.completeJob, { jobId, result: mockInterviewAnalysis, modelUsed: 'gpt-5-mini' });

    const session = await t.run((ctx) => ctx.db.get(ids.voiceSessionId));
    expect(session?.mockInterviewId).toBeDefined();
    await expect(create('third')).rejects.toThrow('already analysed');
  });

  it('refuses to analyse a call too short to have been an interview', async () => {
    const t = makeConvexTest();
    const ids = await seed(t);
    await t.run((ctx) => ctx.db.patch(ids.voiceSessionId, { usedSeconds: 12 }));
    await expect(
      t.withIdentity({ subject: ids.userId }).mutation(api.aiJobs.create, {
        bridgeSecret: BRIDGE_SECRET,
        type: 'mockInterviewVoice',
        systemPrompt: 'system',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 100,
        temperature: 0,
        persistContext: CASES.mockInterviewVoice.context(ids),
      }),
    ).rejects.toThrow('nothing to analyse');
  });

  it('refuses a voice analysis job without its call', async () => {
    const t = makeConvexTest();
    const ids = await seed(t);
    await expect(
      t.withIdentity({ subject: ids.userId }).mutation(api.aiJobs.create, {
        bridgeSecret: BRIDGE_SECRET,
        type: 'mockInterviewVoice',
        systemPrompt: 'system',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 100,
        temperature: 0,
      }),
    ).rejects.toThrow('require their voice session');
  });

  it('fails the completion atomically, with a log-safe reason, when the row cannot be inserted', async () => {
    const t = makeConvexTest();
    const ids = await seed(t);
    const jobId = await insertProcessingJob(t, ids.userId, 'mockInterviewVoice', CASES.mockInterviewVoice.context(ids));
    const { verdict: _verdict, ...incomplete } = mockInterviewAnalysis;

    await expect(
      t.mutation(internal.aiJobs.completeJob, {
        jobId,
        result: { ...incomplete, strengths: ['SECRET CAREER TEXT'] },
        modelUsed: 'gpt-5-mini',
      }),
    ).rejects.toThrow(/^Feature row insert failed for mockInterviewVoice(?! .*SECRET)/);

    const job = await t.run((ctx) => ctx.db.get(jobId));
    expect(job?.status).toBe('processing');
    expect(await t.run((ctx) => ctx.db.query('mockInterviews').collect())).toHaveLength(0);

    await t.mutation(internal.aiJobs.failJob, { jobId, error: 'PROVIDER_FAILURE' });
    expect((await t.run((ctx) => ctx.db.get(jobId)))?.persistContext).toBeUndefined();
  });

  it('titles the persisted row once it has committed', async () => {
    vi.useFakeTimers();
    try {
      process.env.OPENAI_API_KEY = 'test-key';
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify({ output_text: '"Entrevista en Amazon"' }))),
      );
      const t = makeConvexTest();
      const ids = await seed(t);
      const jobId = await insertProcessingJob(
        t,
        ids.userId,
        'mockInterviewVoice',
        CASES.mockInterviewVoice.context(ids),
      );

      await t.mutation(internal.aiJobs.completeJob, { jobId, result: mockInterviewAnalysis, modelUsed: 'gpt-5-mini' });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      const [row] = await t.run((ctx) => ctx.db.query('mockInterviews').collect());
      expect(row.title).toBe('Entrevista en Amazon');
    } finally {
      delete process.env.OPENAI_API_KEY;
      vi.useRealTimers();
    }
  });
});

describe('web jobs and MCP reservations share the last slot', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  const createRoastJob = (asUser: ReturnType<ConvexTestHarness['withIdentity']>) =>
    asUser.mutation(api.aiJobs.create, {
      bridgeSecret: BRIDGE_SECRET,
      type: 'cvRoast',
      systemPrompt: 'system',
      userMessage: '[{"type":"text","text":"cv"}]',
      toolDefinition: '{"name":"submit_cv_analysis"}',
      toolChoiceType: 'tool',
      model: 'gpt-5-mini',
      maxTokens: 100,
      temperature: 0,
    });

  it('refuses an MCP reservation while a web job holds the free slot', async () => {
    const t = makeConvexTest();
    const { userId } = await seed(t);
    const asUser = t.withIdentity({ subject: userId });
    // Inserted directly: a job created through aiJobs.create would be scheduled
    // and could settle (no AI key in tests) before the reservation is tried.
    await insertProcessingJob(t, userId, 'cvRoast', { feature: 'cvRoast', cvContent: 'CV', brutalityLevel: 'brutal' });

    await expect(asUser.mutation(api.aiUsageReservations.reserve, { feature: 'cvRoast' })).rejects.toThrow();
  });

  it('refuses a web job while an MCP reservation holds the free slot', async () => {
    const t = makeConvexTest();
    const asUser = t.withIdentity({ subject: (await seed(t)).userId });
    await asUser.mutation(api.aiUsageReservations.reserve, { feature: 'cvRoast' });

    await expect(createRoastJob(asUser)).rejects.toThrow();
  });
});

describe('aiJobs.create checks the persistContext it stores', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  const createArgs = {
    bridgeSecret: BRIDGE_SECRET,
    systemPrompt: 'system',
    userMessage: '[{"type":"text","text":"answer"}]',
    toolDefinition: '{"name":"tool"}',
    toolChoiceType: 'tool',
    model: 'gpt-5-mini',
    maxTokens: 100,
    temperature: 0,
  };

  async function seedAdmins() {
    const t = makeConvexTest();
    // Admins bypass quota, so each rejection below comes from the context check.
    const [owner, other] = await t.run(async (ctx) => {
      const now = Date.now();
      const ownerId = await ctx.db.insert('users', { email: 'owner@test.com', isAdmin: true });
      const otherId = await ctx.db.insert('users', { email: 'other@test.com', isAdmin: true });
      const otherApplication = await ctx.db.insert('jobApplications', {
        userId: otherId,
        company: 'Other',
        role: 'Role',
        status: 'saved',
        createdAt: now,
        updatedAt: now,
      });
      return [ownerId, { otherId, otherApplication }];
    });
    return { t, asOwner: t.withIdentity({ subject: owner }), owner, ...other };
  }

  it('stores a valid context on the job', async () => {
    const { t, asOwner } = await seedAdmins();
    const jobId = await asOwner.mutation(api.aiJobs.create, {
      ...createArgs,
      type: 'coverLetter',
      persistContext: { feature: 'coverLetter', company: 'Acme', role: 'PM', tone: 'concise', locale: 'es' },
    });
    expect((await t.run((ctx) => ctx.db.get(jobId)))?.persistContext).toMatchObject({ company: 'Acme' });
  });

  it('rejects a context for another feature', async () => {
    const { asOwner, otherApplication } = await seedAdmins();
    await expect(
      asOwner.mutation(api.aiJobs.create, {
        ...createArgs,
        type: 'cvRoast',
        persistContext: { feature: 'jobFit', jobApplicationId: otherApplication },
      }),
    ).rejects.toThrow('persistContext does not match the job type');
  });

  it("rejects another user's job application", async () => {
    const { asOwner, otherApplication } = await seedAdmins();
    await expect(
      asOwner.mutation(api.aiJobs.create, {
        ...createArgs,
        type: 'jobFit',
        persistContext: { feature: 'jobFit', jobApplicationId: otherApplication },
      }),
    ).rejects.toThrow('Job application not found');
  });

  it("rejects another user's voice call", async () => {
    const { t, asOwner, otherId } = await seedAdmins();
    const voiceSessionId = await t.run((ctx) =>
      ctx.db.insert('voiceInterviewSessions', {
        userId: otherId,
        status: 'ended',
        company: 'amazon',
        role: 'PM',
        interviewType: 'mixed',
        durationMinutes: 15,
        language: 'es',
        metered: true,
        reservedSeconds: 1020,
        usedSeconds: 60,
        createdAt: Date.now(),
        transcript: voiceTranscript,
      }),
    );
    await expect(
      asOwner.mutation(api.aiJobs.create, {
        ...createArgs,
        type: 'mockInterviewVoice',
        persistContext: { feature: 'mockInterviewVoice', voiceSessionId },
      }),
    ).rejects.toThrow('Voice session not found');
  });
});
