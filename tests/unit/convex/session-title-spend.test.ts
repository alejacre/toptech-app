// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/** Session titles call OpenAI from a Convex action with no aiJobs row; their tokens still reach the ledger. */
describe('session title spend', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-key';
  });
  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
  });

  it("records the title call's tokens for the row's owner, priced on gpt-6-luna", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              output_text: 'Perfil con gancho',
              usage: { input_tokens: 2_000_000, output_tokens: 400_000 },
            }),
            { status: 200 },
          ),
      ),
    );
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'title@test.com' }));
    const id = await t.run((ctx) =>
      ctx.db.insert('linkedinReviews', {
        userId,
        profileData: { hasPhoto: true, hasBanner: false },
        analysis: {
          overallScore: 75,
          sevenSecondVerdict: 'v',
          subscores: { firstImpression: 75, recruiterAppeal: 75, keywordOptimization: 75 },
          sections: [],
          keywordAnalysis: { found: [], missing: [], tip: 't' },
          headlineSuggestions: [],
          quickWins: [],
        },
        createdAt: 1,
      }),
    );

    await t.action(internal.sessionTitles.generate, { record: { table: 'linkedinReviews', id }, locale: 'es' });

    expect((await t.run((ctx) => ctx.db.get(id)))?.title).toBe('Perfil con gancho');
    const rows = await t.run((ctx) => ctx.db.query('aiSpendDaily').collect());
    // USD 0.10 / 0.50 per million: 0.2 + 0.2.
    expect(rows.find((row) => row.userId === userId)?.costUsd).toBeCloseTo(0.4, 10);
    expect(rows.find((row) => row.userId === undefined)).toMatchObject({ jobs: 1, inputTokens: 2_000_000 });
  });
});
