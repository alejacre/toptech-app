// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { cvAnalysis } from '../../fixtures/ai-output/feature-rows';
import { makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

/**
 * The legacy Resume Builder's MCP hand-off builds the row from the job's own,
 * already gated result: nothing the caller sends becomes resume text.
 */

type T = ConvexTestHarness;

const resume = {
  sections: [
    {
      sectionName: 'Experience',
      originalText: 'Built internal tools.',
      improvedText: 'Built internal tools.',
      tips: ['Add measurable impact.'],
    },
  ],
  atsKeywords: ['internal tools'],
};

async function seed(t: T, email: string) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email });
    const roastId = await ctx.db.insert('cvRoasts', {
      userId,
      cvContent: 'Synthetic CV',
      brutalityLevel: 'balanced',
      analysis: cvAnalysis,
      createdAt: Date.now(),
    });
    const jobId = await ctx.db.insert('aiJobs', {
      userId,
      type: 'resumeBuilder',
      status: 'completed',
      systemPrompt: '',
      userMessage: '',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'gpt-6-luna',
      maxTokens: 100,
      temperature: 0,
      result: resume,
      modelUsed: 'gpt-6-luna',
      createdAt: Date.now(),
    });
    return { userId, roastId, jobId };
  });
}

const asUser = (t: T, userId: Id<'users'>) => t.withIdentity({ subject: userId });

describe('generatedResumes.saveFromJobForUser', () => {
  it("saves the job's own result once, however often it is called", async () => {
    const t = makeConvexTest();
    const { userId, roastId, jobId } = await seed(t, 'builder@test.com');

    const first = await asUser(t, userId).mutation(internal.generatedResumes.saveFromJobForUser, {
      aiJobId: jobId,
      roastId,
      locale: 'es',
    });
    const second = await asUser(t, userId).mutation(internal.generatedResumes.saveFromJobForUser, {
      aiJobId: jobId,
      roastId,
      locale: 'es',
    });

    expect(second).toBe(first);
    const rows = await t.run((ctx) => ctx.db.query('generatedResumes').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId, roastId, aiJobId: jobId, ...resume, modelUsed: 'gpt-6-luna' });
  });

  it("refuses another user's job and stores nothing", async () => {
    const t = makeConvexTest();
    const owner = await seed(t, 'owner@test.com');
    const other = await seed(t, 'other@test.com');

    await expect(
      asUser(t, other.userId).mutation(internal.generatedResumes.saveFromJobForUser, {
        aiJobId: owner.jobId,
        roastId: other.roastId,
        locale: 'es',
      }),
    ).rejects.toThrow('AI job not found');
    expect(await t.run((ctx) => ctx.db.query('generatedResumes').collect())).toHaveLength(0);
  });

  it("refuses a roast that is not the caller's", async () => {
    const t = makeConvexTest();
    const owner = await seed(t, 'owner@test.com');
    const other = await seed(t, 'other@test.com');

    await expect(
      asUser(t, other.userId).mutation(internal.generatedResumes.saveFromJobForUser, {
        aiJobId: other.jobId,
        roastId: owner.roastId,
        locale: 'es',
      }),
    ).rejects.toThrow(/CV analysis not found/);
  });
});
