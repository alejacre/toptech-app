// @vitest-environment node
/**
 * Real-handler tests for `linkedinReviews.save` (convex-test → real schema +
 * real argument validator + real handler).
 *
 * ## The incident these lock down
 * Students hit `[CONVEX M(linkedinReviews:save)] Server Error` clicking
 * "Analizar Perfil". Root cause: the client passed Claude's raw tool output to
 * a strict Convex `v.object(...)` validator. Convex rejects `null` for optional
 * fields (absent ≠ nullable) and rejects unknown keys  -  and in PRODUCTION it
 * redacts both to a bare "Server Error", so the failure was invisible.
 *
 * These tests run the ACTUAL validator (convex-test enforces it), so they fail
 * loudly if the validator and the client sanitizer (`sanitizeLinkedInAnalysis`)
 * ever drift again. A pure client-side unit test could not have caught the
 * original bug because the `as` cast hides the mismatch at compile time.
 */
import { describe, it, expect } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, runFeatureRowEffects } from '../_convex-test-setup';
import { sanitizeLinkedInAnalysis } from '@/lib/ai/utils/sanitize-linkedin-analysis';

// A realistic RAW LLM tool output: null optionals + extra keys, exactly the
// shapes Claude emits that broke production.
const RAW_LLM_OUTPUT = {
  overallScore: 62,
  sevenSecondVerdict: 'Perfil genérico que no destaca.',
  subscores: { firstImpression: 55, recruiterAppeal: 60, keywordOptimization: 48 },
  sections: [
    // `current: null`  -  the dominant failure: LLM emits null for an empty optional
    { name: 'Headline', score: 45, current: null, goods: ['a'], issues: ['b'], suggestions: ['c'] },
    { name: 'About', score: 70, current: 'Real content', goods: [], issues: [], suggestions: [] },
  ],
  keywordAnalysis: { found: ['Java'], missing: ['AWS'], tip: 'Añade keywords' },
  headlineSuggestions: ['h1', 'h2', 'h3'],
  quickWins: [{ action: 'Cambia el headline', time: '2 min', impact: 'HIGH' }],
  // Shown live and in the PDF; persisted since the validator learned the field.
  networkingTips: ['comenta en posts'],
};

async function seedAdmin() {
  const t = makeConvexTest();
  // linkedin free-plan limit is 0, so use an admin (unlimited) to reach the insert.
  const userId = await t.run(async (ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));
  return { t, asUser: t.withIdentity({ subject: userId as string }), userId };
}

const baseArgs = (analysis: unknown) => ({
  profileData: { hasPhoto: true, hasBanner: true, targetRole: 'cloud' },
  analysis,
});

describe('linkedinReviews.save  -  validator regression guard', () => {
  it('REPRODUCES the bug: raw LLM output (null optional) is rejected by the validator', async () => {
    const { asUser } = await seedAdmin();
    await expect(
      asUser.mutation(internal.linkedinReviews.saveForUser, baseArgs(RAW_LLM_OUTPUT) as never),
    ).rejects.toThrow();
  });

  it('REPRODUCES the bug: raw LLM output with extra nested key is rejected', async () => {
    const { asUser } = await seedAdmin();
    const withExtra = {
      ...RAW_LLM_OUTPUT,
      sections: [{ ...RAW_LLM_OUTPUT.sections[1], extraLLMKey: 'oops' }],
    };
    await expect(asUser.mutation(internal.linkedinReviews.saveForUser, baseArgs(withExtra) as never)).rejects.toThrow(
      /Unexpected field/,
    );
  });

  it('THE FIX: sanitized output passes the validator and persists a row', async () => {
    const { asUser, t, userId } = await seedAdmin();
    const clean = sanitizeLinkedInAnalysis(RAW_LLM_OUTPUT, { hasImages: true });

    const id = await asUser.mutation(internal.linkedinReviews.saveForUser, baseArgs(clean) as never);
    expect(id).toBeTruthy();

    const row = await t.run(async (ctx) => ctx.db.get(id));
    expect(row).not.toBeNull();
    expect(row!.userId).toBe(userId);
    expect(row!.analysis.overallScore).toBe(62);
    // The null optional became absent, and the real one survived.
    expect(row!.analysis.sections[0].current).toBeUndefined();
    expect(row!.analysis.sections[1].current).toBe('Real content');
    await runFeatureRowEffects(t);

    const progress = await asUser.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((milestone) => milestone.type === 'linkedin')).toMatchObject({
      status: 'completed',
      source: 'student',
    });
  });

  it('THE FIX: sanitized output with all optional blocks present still validates', async () => {
    const { asUser } = await seedAdmin();
    const fat = {
      ...RAW_LLM_OUTPUT,
      visualAnalysis: {
        bannerScore: 50,
        bannerFeedback: 'b',
        photoScore: 60,
        photoFeedback: 'p',
        visualCoherence: 55,
        visualTip: 't',
        extra: 'drop',
      },
      benchmarks: { vsIndustryAverage: 'above', vsTopPerformers: 'gaps', strengths: ['s'], gaps: ['g'] },
      rewrites: {
        headlines: [{ text: 'H', focus: 'search' }],
        about: 'about',
        experience: [{ role: 'SE', company: 'Acme', rewrite: 'r', extra: 1 }],
      },
      keywordDensity: {
        roleKeywords: [{ keyword: 'java', count: 2, density: 1.5 }],
        industryKeywords: [],
        overallDensityScore: 40,
        recommendations: ['r'],
      },
    };
    const clean = sanitizeLinkedInAnalysis(fat, { hasImages: true });
    const id = await asUser.mutation(internal.linkedinReviews.saveForUser, baseArgs(clean) as never);
    expect(id).toBeTruthy();
    const row = await asUser.query(api.linkedinReviews.getById, { id });
    expect(row?.analysis.benchmarks).toMatchObject({
      vsIndustryAverage: 'above',
      vsTopPerformers: 'gaps',
    });
  });

  it('persists networking tips so history shows what the live view showed', async () => {
    const { asUser } = await seedAdmin();
    const clean = sanitizeLinkedInAnalysis(
      { ...RAW_LLM_OUTPUT, networkingTips: ['tip 1', 7, 'tip 2'] },
      {
        hasImages: false,
      },
    );
    const id = await asUser.mutation(internal.linkedinReviews.saveForUser, baseArgs(clean) as never);
    const row = await asUser.query(api.linkedinReviews.getById, { id });
    expect(row?.analysis.networkingTips).toEqual(['tip 1', 'tip 2']);
  });

  it("does not reuse another user's saved review or complete their milestone", async () => {
    const t = makeConvexTest();
    const [firstUserId, secondUserId] = await t.run(async (ctx) =>
      Promise.all([
        ctx.db.insert('users', { email: 'first@test.com', isAdmin: true }),
        ctx.db.insert('users', { email: 'second@test.com', isAdmin: true }),
      ]),
    );
    const jobId = await t.run((ctx) =>
      ctx.db.insert('aiJobs', {
        userId: firstUserId,
        type: 'linkedin',
        status: 'completed',
        systemPrompt: '',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'claude-haiku-4-5-20251001',
        maxTokens: 4096,
        temperature: 1,
        createdAt: Date.now(),
      }),
    );
    const args = { ...baseArgs(sanitizeLinkedInAnalysis(RAW_LLM_OUTPUT, { hasImages: true })), aiJobId: jobId };
    await t
      .withIdentity({ subject: firstUserId as string })
      .mutation(internal.linkedinReviews.saveForUser, args as never);

    const secondUser = t.withIdentity({ subject: secondUserId as string });
    await expect(secondUser.mutation(internal.linkedinReviews.saveForUser, args as never)).rejects.toThrow(
      /does not belong to this user/,
    );
    const progress = await secondUser.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((milestone) => milestone.type === 'linkedin')?.status).toBe('available');
  });

  it('is idempotent per aiJobId (does not double-insert on retry)', async () => {
    const { asUser, t, userId } = await seedAdmin();
    const jobId = await t.run(async (ctx) =>
      ctx.db.insert('aiJobs', {
        userId: (await ctx.db.query('users').first())!._id,
        type: 'linkedin',
        status: 'completed',
        systemPrompt: '',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'claude-haiku-4-5-20251001',
        maxTokens: 4096,
        temperature: 1,
        createdAt: Date.now(),
      }),
    );
    const clean = sanitizeLinkedInAnalysis(RAW_LLM_OUTPUT, { hasImages: true });
    const args = { ...baseArgs(clean), aiJobId: jobId };

    const first = await asUser.mutation(internal.linkedinReviews.saveForUser, args as never);
    const second = await asUser.mutation(internal.linkedinReviews.saveForUser, args as never);
    expect(second).toBe(first);

    const count = await t.run(async (ctx) => (await ctx.db.query('linkedinReviews').take(10)).length);
    expect(count).toBe(1);
    await runFeatureRowEffects(t);

    const milestoneState = await t.run(async (ctx) => ({
      milestones: await ctx.db
        .query('userMilestones')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      audits: await ctx.db.query('milestoneAuditEvents').collect(),
    }));
    expect(milestoneState.milestones.filter((milestone) => milestone.type === 'linkedin')).toHaveLength(1);
    expect(milestoneState.audits).toHaveLength(1);
  });
});
