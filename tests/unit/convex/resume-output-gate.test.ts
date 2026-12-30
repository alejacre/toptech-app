// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * The generated-resume save must not persist content that violates the finite
 * output contract the aiJob flow enforces
 * (src/lib/ai/utils/resume-output-invariants.ts), whatever its caller passes.
 * CV roasts have no such save: completeJob persists them from the gated result.
 */

const validAnalysis = {
  atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
  overallScore: 70,
  percentile: 'top 30%',
  sixSecondVerdict: 'Clear',
  sections: [{ name: 'Experience', score: 70, verdict: 'Relevant and concise' }],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'Solid',
};

async function seedUser(t: ReturnType<typeof makeConvexTest>) {
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'gate@test.com', isAdmin: true }));
  return { userId, asUser: t.withIdentity({ subject: userId as string }) };
}

describe('resume output persistence gate', () => {
  it('rejects a generated resume with editorial tip directives supplied directly by a client', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedUser(t);
    const roastId = await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'balanced',
        analysis: validAnalysis,
        createdAt: Date.now(),
      }),
    );

    await expect(
      asUser.mutation(internal.generatedResumes.saveForUser, {
        roastId,
        sections: [
          {
            sectionName: 'Experience',
            originalText: 'Built tools.',
            improvedText: 'Built internal tools with TypeScript.',
            tips: ['Añade métricas de impacto a esta sección'],
          },
        ],
        atsKeywords: ['typescript'],
        locale: 'es',
      }),
    ).rejects.toThrow(/persistence contract:[\s\S]*editorial-directive/);
    expect(await t.run((ctx) => ctx.db.query('generatedResumes').collect())).toHaveLength(0);
  });

  it('accepts a contract-passing generated resume', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedUser(t);
    const roastId = await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'balanced',
        analysis: validAnalysis,
        createdAt: Date.now(),
      }),
    );

    const id = await asUser.mutation(internal.generatedResumes.saveForUser, {
      roastId,
      sections: [
        {
          sectionName: 'Experience',
          originalText: 'Built tools.',
          improvedText: 'Built internal tools with TypeScript.',
          tips: ['Quantified impact strengthens this section.'],
        },
      ],
      atsKeywords: ['typescript'],
      locale: 'es',
    });
    expect(id).toBeDefined();
  });

  describe('placeholder allowlist derived from the owned aiJob prompt', () => {
    // The production resume-builder prompt instructs the model to keep
    // unanswered-gap placeholders verbatim; the full aiJob gate accepts them
    // via the prompt-derived allowlist. Persistence must accept exactly the
    // same output (same parser over the same server-stored prompt).
    const authorizedPlaceholder = '[freelance/part-time - especificar]';

    async function seedResumeJob(
      t: ReturnType<typeof makeConvexTest>,
      userId: Awaited<ReturnType<typeof seedUser>>['userId'],
    ) {
      const promptText = `### Gaps sin responder (mantener placeholders EXACTAMENTE como se muestran)\n<UNANSWERED_PLACEHOLDERS>\n${JSON.stringify([{ question: 'Employment type?', placeholder: authorizedPlaceholder }])}\n</UNANSWERED_PLACEHOLDERS>`;
      return await t.run((ctx) =>
        ctx.db.insert('aiJobs', {
          userId,
          type: 'resumeBuilder',
          status: 'completed',
          systemPrompt: 'system',
          userMessage: JSON.stringify([{ type: 'text', text: promptText }]),
          toolDefinition: '{}',
          toolChoiceType: 'tool',
          model: 'claude-haiku-4-5-20251001',
          maxTokens: 100,
          temperature: 0,
          result: {},
          modelUsed: 'claude-haiku-4-5-20251001',
          createdAt: Date.now(),
          completedAt: Date.now(),
        }),
      );
    }

    function sectionsWith(improvedText: string) {
      return [
        {
          sectionName: 'Experience',
          originalText: 'Software developer at Acme.',
          improvedText,
          tips: ['Quantified impact strengthens this section.'],
        },
      ];
    }

    it('accepts a generated resume containing placeholders the job prompt authorized', async () => {
      const t = makeConvexTest();
      const { userId, asUser } = await seedUser(t);
      const roastId = await t.run((ctx) =>
        ctx.db.insert('cvRoasts', {
          userId,
          cvContent: 'Synthetic CV',
          brutalityLevel: 'balanced',
          analysis: validAnalysis,
          createdAt: Date.now(),
        }),
      );
      const aiJobId = await seedResumeJob(t, userId);

      const id = await asUser.mutation(internal.generatedResumes.saveForUser, {
        roastId,
        sections: sectionsWith(`Software developer at Acme ${authorizedPlaceholder}.`),
        atsKeywords: ['typescript'],
        locale: 'es',
        aiJobId,
      });
      expect(id).toBeDefined();
      const row = await t.run((ctx) => ctx.db.get(id));
      expect(row?.sections?.[0]?.improvedText).toContain(authorizedPlaceholder);
    });

    it('rejects placeholders the job prompt did not authorize', async () => {
      const t = makeConvexTest();
      const { userId, asUser } = await seedUser(t);
      const roastId = await t.run((ctx) =>
        ctx.db.insert('cvRoasts', {
          userId,
          cvContent: 'Synthetic CV',
          brutalityLevel: 'balanced',
          analysis: validAnalysis,
          createdAt: Date.now(),
        }),
      );
      const aiJobId = await seedResumeJob(t, userId);

      await expect(
        asUser.mutation(internal.generatedResumes.saveForUser, {
          roastId,
          sections: sectionsWith('Software developer at [COMPANY NAME].'),
          atsKeywords: ['typescript'],
          locale: 'es',
          aiJobId,
        }),
      ).rejects.toThrow(/persistence contract:[\s\S]*placeholder-token/);
      expect(await t.run((ctx) => ctx.db.query('generatedResumes').collect())).toHaveLength(0);
    });

    it('rejects placeholder tokens when the caller supplies no aiJob', async () => {
      const t = makeConvexTest();
      const { userId, asUser } = await seedUser(t);
      const roastId = await t.run((ctx) =>
        ctx.db.insert('cvRoasts', {
          userId,
          cvContent: 'Synthetic CV',
          brutalityLevel: 'balanced',
          analysis: validAnalysis,
          createdAt: Date.now(),
        }),
      );

      await expect(
        asUser.mutation(internal.generatedResumes.saveForUser, {
          roastId,
          sections: sectionsWith(`Software developer at Acme ${authorizedPlaceholder}.`),
          atsKeywords: ['typescript'],
          locale: 'es',
        }),
      ).rejects.toThrow(/persistence contract:[\s\S]*placeholder-token/);
      expect(await t.run((ctx) => ctx.db.query('generatedResumes').collect())).toHaveLength(0);
    });
  });
});
