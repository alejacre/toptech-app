// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

/**
 * A synchronous user-MCP run (`aiJob.runSyncAndSave`) persists like a
 * background job: admitted against the plan, every id the caller's own, a
 * Free-plan account's result cut to its preview, the row inserted from the
 * model's own result in one transaction.
 */

type T = ConvexTestHarness;
const DAY_MS = 24 * 60 * 60 * 1000;

async function seedUser(t: T, email = 'mcp@test.com'): Promise<Id<'users'>> {
  return await t.run((ctx) => ctx.db.insert('users', { email }));
}

async function grantPro(t: T, userId: Id<'users'>) {
  const now = Date.now();
  await t.run((ctx) =>
    ctx.db.insert('billingSubscriptions', {
      userId,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: now + 80 * DAY_MS,
      createdAt: now - 10 * DAY_MS,
      updatedAt: now,
    }),
  );
}

const asUser = (t: T, userId: Id<'users'>) => t.withIdentity({ subject: `${userId}|mcp-user-session` });

const letter = { letter: 'Dear Acme', keyMatches: ['SQL'], suggestions: ['Name the team'] };

const coverLetterContext = {
  feature: 'coverLetter' as const,
  company: 'Acme',
  role: 'Data Engineer',
  tone: 'professional',
  locale: 'es',
};

const syncParams = {
  type: 'coverLetter',
  systemPrompt: 'system',
  userMessage: JSON.stringify([{ type: 'text', text: 'posting' }]),
  toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  model: 'gpt-6-luna',
  maxTokens: 100,
  temperature: 0,
};

function stubOpenAI(toolInput: Record<string, unknown>) {
  const fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          output: [{ type: 'function_call', name: 'submit', arguments: JSON.stringify(toolInput) }],
          usage: { input_tokens: 10, output_tokens: 10 },
        }),
        { status: 200 },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const linkedinReview = {
  overallScore: 58,
  sevenSecondVerdict: 'LOCKED-VERDICT',
  subscores: { firstImpression: 50, recruiterAppeal: 60, keywordOptimization: 40 },
  sections: [{ name: 'Titular', score: 5, goods: ['g'], issues: ['LOCKED-ISSUE'], suggestions: ['s'] }],
  keywordAnalysis: { found: ['SQL'], missing: ['LOCKED-KEYWORD'], tip: 'Tip' },
  headlineSuggestions: [],
  quickWins: [
    { action: 'P1', time: '5 min', impact: 'high' },
    { action: 'P2', time: '5 min', impact: 'high' },
    { action: 'P3', time: '5 min', impact: 'high' },
    { action: 'LOCKED-P4', time: '5 min', impact: 'low' },
  ],
};

const fit = {
  overallScore: 80,
  recommendation: 'apply',
  recommendationReasoning: 'Strong fit',
  dimensions: [],
  gaps: [],
  strengths: ['SQL'],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('aiJob.runSyncAndSave', () => {
  it('runs the call and saves its result as the feature row, in Convex', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    stubOpenAI(letter);
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);

    const saved = await asUser(t, userId).action(internal.aiJob.runSyncAndSave, {
      params: syncParams,
      persistContext: coverLetterContext,
    });

    expect(saved).toMatchObject({ result: letter, modelUsed: 'gpt-6-luna' });
    const row = await t.run((ctx) => ctx.db.get(saved.resultId as Id<'coverLetters'>));
    expect(row).toMatchObject({ userId, company: 'Acme', letter: 'Dear Acme', model: 'gpt-6-luna' });
  });

  it('refuses a context of another feature before calling the model', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetchMock = stubOpenAI(letter);
    const t = makeConvexTest();
    const userId = await seedUser(t);

    await expect(
      asUser(t, userId).action(internal.aiJob.runSyncAndSave, {
        params: { ...syncParams, type: 'salary' },
        persistContext: coverLetterContext,
      }),
    ).rejects.toThrow('persistContext does not match');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('aiJobSync.persistResult', () => {
  it('stores only the preview for a Free-plan account and returns that cut', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);

    const saved = await asUser(t, userId).mutation(internal.aiJobSync.persistResult, {
      persistContext: { feature: 'linkedin', hasImages: false, profileText: 'SQL '.repeat(20), locale: 'es' },
      result: linkedinReview,
      modelUsed: 'gpt-6-luna',
    });

    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row._id).toBe(saved.resultId);
    expect(row.freePreview).toEqual({ lockedCount: 1 });
    expect(row.hasScreenshot).toBe(false);
    expect(JSON.stringify(row)).not.toMatch(/LOCKED-/);
    expect(JSON.stringify(saved.result)).not.toMatch(/LOCKED-/);
  });

  it('keeps the full review for a paying account', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);

    await asUser(t, userId).mutation(internal.aiJobSync.persistResult, {
      persistContext: { feature: 'linkedin', hasImages: false, locale: 'es' },
      result: linkedinReview,
      modelUsed: 'gpt-6-luna',
    });

    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row.freePreview).toBeUndefined();
    expect(row.analysis.quickWins).toHaveLength(4);
  });

  it('creates a new application together with its fit', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);

    const saved = await asUser(t, userId).mutation(internal.aiJobSync.persistResult, {
      persistContext: {
        feature: 'jobFit',
        newApplication: { company: ' Acme ', role: 'Data Engineer', jobDescription: 'Build pipelines' },
      },
      result: fit,
      modelUsed: 'gpt-6-luna',
    });

    const application = await t.run((ctx) => ctx.db.get(saved.jobApplicationId!));
    expect(application).toMatchObject({ userId, company: 'Acme', status: 'saved' });
    const row = await t.run((ctx) => ctx.db.get(saved.resultId as Id<'jobFitResults'>));
    expect(row).toMatchObject({ jobApplicationId: saved.jobApplicationId, overallScore: 80 });
  });

  it('creates no application when the plan limit refuses the fit', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    // The Free plan's fits are all used.
    await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++) {
        const jobApplicationId = await ctx.db.insert('jobApplications', {
          userId,
          company: 'Old',
          role: 'Old',
          status: 'saved',
          createdAt: i + 1,
          updatedAt: i + 1,
        });
        await ctx.db.insert('jobFitResults', { userId, jobApplicationId, ...fit, createdAt: i + 1 });
      }
    });

    await expect(
      asUser(t, userId).mutation(internal.aiJobSync.persistResult, {
        persistContext: { feature: 'jobFit', newApplication: { company: 'Acme', role: 'SWE', jobDescription: 'x' } },
        result: fit,
        modelUsed: 'gpt-6-luna',
      }),
    ).rejects.toThrow(/límite/);
    const applications = await t.run((ctx) => ctx.db.query('jobApplications').collect());
    expect(applications.map((row) => row.company)).toEqual(['Old', 'Old']);
  });

  it("refuses another user's application and stores nothing", async () => {
    const t = makeConvexTest();
    const owner = await seedUser(t, 'owner@test.com');
    const userId = await seedUser(t);
    await grantPro(t, userId);
    const foreign = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: owner,
        company: 'Acme',
        role: 'SWE',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as never),
    );

    await expect(
      asUser(t, userId).mutation(internal.aiJobSync.persistResult, {
        persistContext: { feature: 'jobFit', jobApplicationId: foreign },
        result: fit,
        modelUsed: 'gpt-6-luna',
      }),
    ).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query('jobFitResults').collect())).toHaveLength(0);
  });
});
