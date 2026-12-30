// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

const cvAnalysis = {
  atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
  overallScore: 70,
  percentile: 'competitive',
  sixSecondVerdict: 'Clear',
  sections: [{ name: 'Experience', score: 70, verdict: 'Relevant and concise' }],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'Solid',
};

async function insertCompletedResumeJob(t: ReturnType<typeof makeConvexTest>, userId: Id<'users'>) {
  return await t.run((ctx) =>
    ctx.db.insert('aiJobs', {
      userId,
      type: 'resumeBuilder',
      status: 'completed',
      systemPrompt: 'system',
      userMessage: '[]',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'claude-haiku-4-5-20251001',
      maxTokens: 100,
      temperature: 0,
      result: {},
      modelUsed: 'claude-haiku-4-5-20251001',
      mcpContext: JSON.stringify({ version: 1, feature: 'resumeBuilder' }),
      createdAt: Date.now(),
      completedAt: Date.now(),
    }),
  );
}

describe('asynchronous MCP persistence', () => {
  it('persists one generated resume per completed AI job and keeps its roast binding', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'async-resume@test.com', isAdmin: true }));
    const roastId = await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'savage',
        analysis: cvAnalysis,
        createdAt: Date.now(),
      }),
    );
    const aiJobId = await insertCompletedResumeJob(t, userId);
    const asUser = t.withIdentity({ subject: userId as string });
    const args = {
      roastId,
      sections: [
        {
          sectionName: 'Experience',
          originalText: 'Built internal tools with TypeScript.',
          improvedText: 'Built internal tools with TypeScript.',
          tips: ['Quantified impact strengthens this section.'],
        },
      ],
      atsKeywords: ['program management'],
      locale: 'es',
      aiJobId,
    };

    const first = await asUser.mutation(internal.generatedResumes.saveForUser, args);
    const retry = await asUser.mutation(internal.generatedResumes.saveForUser, args);

    expect(retry).toBe(first);
    const rows = await t.run((ctx) => ctx.db.query('generatedResumes').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ aiJobId, roastId, userId });
  });

  it("saves a free user's last allowed resume builder run, which completeJob already billed", async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'last-slot@test.com' }));
    const { roastId, aiJobId } = await t.run(async (ctx) => {
      const now = Date.now();
      const roastId = await ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'savage',
        analysis: cvAnalysis,
        createdAt: now,
      });
      const aiJobId = await ctx.db.insert('aiJobs', {
        userId,
        type: 'resumeBuilder',
        status: 'completed',
        systemPrompt: 'system',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 100,
        temperature: 0,
        result: {},
        modelUsed: 'gpt-5-mini',
        resumeContext: { target: 'document', kind: 'improve' },
        createdAt: now,
        completedAt: now,
      });
      // The free plan's three assists, the last one recorded by this job's completion.
      for (const jobId of [undefined, undefined, aiJobId]) {
        await ctx.db.insert('resumeAssists', {
          userId,
          target: 'document',
          kind: 'improve',
          aiJobId: jobId,
          createdAt: now,
        });
      }
      return { roastId, aiJobId };
    });

    const id = await t.withIdentity({ subject: userId as string }).mutation(internal.generatedResumes.saveForUser, {
      roastId,
      sections: [
        {
          sectionName: 'Experience',
          originalText: 'Built internal tools with TypeScript.',
          improvedText: 'Built internal tools with TypeScript.',
          tips: ['Quantified impact strengthens this section.'],
        },
      ],
      atsKeywords: ['program management'],
      locale: 'es',
      aiJobId,
    });

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ aiJobId, userId });
  });

  it('rejects an empty generated resume before persistence', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'empty-resume@test.com', isAdmin: true }));
    const roastId = await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'savage',
        analysis: cvAnalysis,
        createdAt: Date.now(),
      }),
    );
    const asUser = t.withIdentity({ subject: userId as string });

    await expect(
      asUser.mutation(internal.generatedResumes.saveForUser, {
        roastId,
        sections: [],
        atsKeywords: ['program management'],
        locale: 'es',
      }),
    ).rejects.toThrow('Generated resume output is incomplete');
  });
});
