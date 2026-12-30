// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, runFeatureRowEffects } from '../_convex-test-setup';
import { cvAnalysis, salaryAnalysis } from '../../fixtures/ai-output/feature-rows';

const salaryFormData = {
  role: 'Engineer',
  companyOrSector: 'Technology',
  location: 'Madrid',
  yearsExperience: '4',
  level: 'senior',
  workMode: 'hybrid',
};

const linkedinAnalysis = {
  overallScore: 70,
  sevenSecondVerdict: 'Clear',
  subscores: { firstImpression: 70, recruiterAppeal: 70, keywordOptimization: 70 },
  sections: [],
  keywordAnalysis: { found: [], missing: [], tip: 'Add keywords' },
  headlineSuggestions: [],
  quickWins: [],
};

const mockInterviewAnalysis = {
  overallScore: 70,
  percentile: 'top 30%',
  verdict: 'Clear',
  contentAnalysis: { score: 70, relevance: '', depth: '', examples: '', feedback: [] },
  structureAnalysis: { score: 70, starMethod: '', clarity: '', flow: '', feedback: [] },
  impactAnalysis: { score: 70, metrics: '', results: '', learnings: '', feedback: [] },
  companyFitAnalysis: { score: 70, alignment: '', values: [], feedback: [] },
  improvements: [],
  improvedResponse: '',
  actionItems: [],
};

const QUESTION = 'Placeholder interview question';

async function seedTwoUsers() {
  const t = makeConvexTest();
  const { firstUserId, secondUserId } = await t.run(async (ctx) => ({
    firstUserId: await ctx.db.insert('users', { email: 'first@example.com', isAdmin: true }),
    secondUserId: await ctx.db.insert('users', { email: 'second@example.com', isAdmin: true }),
  }));
  return {
    t,
    firstUserId,
    secondUserId,
    firstUser: t.withIdentity({ subject: firstUserId as string }),
    secondUser: t.withIdentity({ subject: secondUserId as string }),
  };
}

// Web results are persisted by completeJob, whose context is ownership-checked
// in aiJobs.create (ai-job-persistence.test.ts). These cover the internal saves
// the user MCP calls as the token's user.
describe('feature related-record ownership', () => {
  it('records Cover Letter usage in tableCounts', async () => {
    const { t, secondUserId, secondUser } = await seedTwoUsers();

    await secondUser.mutation(internal.coverLetters.saveForUser, {
      company: 'Example',
      role: 'Engineer',
      tone: 'professional',
      locale: 'es',
      letter: 'Synthetic letter',
      keyMatches: [],
      suggestions: [],
    });

    await runFeatureRowEffects(t);
    const counts = await t.run((ctx) => ctx.db.query('tableCounts').collect());
    expect(counts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tableName: 'coverLetters', count: 1 }),
        expect.objectContaining({ tableName: `coverLetters:user:${secondUserId}`, count: 1 }),
      ]),
    );
  });

  it('rejects a salary result linked to another user’s job application', async () => {
    const { t, firstUserId, secondUser } = await seedTwoUsers();
    const jobApplicationId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: firstUserId,
        company: 'Example',
        role: 'Engineer',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    await expect(
      secondUser.mutation(internal.salaryAnalyses.saveForUser, {
        formData: salaryFormData,
        analysis: salaryAnalysis,
        jobApplicationId,
      }),
    ).rejects.toThrow(/Job application not found/);
  });

  it('rejects a cover letter linked to another user’s AI job', async () => {
    const { t, firstUserId, secondUser } = await seedTwoUsers();
    const aiJobId = await t.run((ctx) =>
      ctx.db.insert('aiJobs', {
        userId: firstUserId,
        type: 'coverLetter',
        status: 'completed',
        systemPrompt: '',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'claude-haiku-4-5-20251001',
        maxTokens: 100,
        temperature: 0,
        createdAt: Date.now(),
      }),
    );

    await expect(
      secondUser.mutation(internal.coverLetters.saveForUser, {
        company: 'Example',
        role: 'Engineer',
        tone: 'professional',
        locale: 'es',
        letter: 'Synthetic letter',
        keyMatches: [],
        suggestions: [],
        aiJobId,
      }),
    ).rejects.toThrow(/AI job not found/);
  });

  it('rejects a generated resume sourced from another user’s CV analysis', async () => {
    const { t, firstUserId, secondUser } = await seedTwoUsers();
    const roastId = await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId: firstUserId,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'balanced',
        analysis: cvAnalysis,
        createdAt: Date.now(),
      }),
    );

    await expect(
      secondUser.mutation(internal.generatedResumes.saveForUser, {
        roastId,
        sections: [],
        atsKeywords: [],
        locale: 'es',
      }),
    ).rejects.toThrow(/CV analysis not found/);
  });

  it('rejects a mock interview linked to another user’s job application', async () => {
    const { t, firstUserId, secondUser } = await seedTwoUsers();
    const jobApplicationId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: firstUserId,
        company: 'Example',
        role: 'Engineer',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'ownership-bridge';
    try {
      await expect(
        secondUser.mutation(api.voiceInterviews.reserve, {
          bridgeSecret: 'ownership-bridge',
          company: 'general',
          companyName: 'Example',
          role: 'Engineer',
          interviewType: 'behavioral',
          durationMinutes: 10,
          language: 'es',
          jobApplicationId,
        }),
      ).rejects.toThrow(/Job application not found/);
    } finally {
      delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    }
  });

  it('rejects a LinkedIn result linked to another user’s AI job', async () => {
    const { t, firstUserId, secondUser } = await seedTwoUsers();
    const aiJobId = await t.run((ctx) =>
      ctx.db.insert('aiJobs', {
        userId: firstUserId,
        type: 'linkedin',
        status: 'completed',
        systemPrompt: '',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'claude-haiku-4-5-20251001',
        maxTokens: 100,
        temperature: 0,
        createdAt: Date.now(),
      }),
    );

    await expect(
      secondUser.mutation(internal.linkedinReviews.saveForUser, {
        profileData: { hasPhoto: true, hasBanner: true },
        analysis: linkedinAnalysis,
        aiJobId,
      }),
    ).rejects.toThrow(/AI job not found/);
  });
});

/** One row per feature read below, all owned by the first user. */
async function seedOwnerReads() {
  const users = await seedTwoUsers();
  const userId = users.firstUserId;
  const ids = await users.t.run(async (ctx) => {
    const now = Date.now();
    const storePdf = () =>
      ctx.storage.store(new NodeBlob(['%PDF-placeholder'], { type: 'application/pdf' }) as unknown as Blob);
    const scannedFileId = await storePdf();
    const jobApplicationId = await ctx.db.insert('jobApplications', {
      userId,
      company: 'Example',
      role: 'Engineer',
      status: 'saved',
      createdAt: now,
      updatedAt: now,
    });
    const roast = { userId, brutalityLevel: 'balanced', analysis: cvAnalysis, createdAt: now };
    return {
      userId,
      jobApplicationId,
      scannedFileUrl: await ctx.storage.getUrl(scannedFileId),
      // A scanned PDF stores no text; its original file is what Resume Builder re-reads.
      scannedRoastId: await ctx.db.insert('cvRoasts', { ...roast, cvFileId: scannedFileId, cvContent: '' }),
      textRoastId: await ctx.db.insert('cvRoasts', {
        ...roast,
        cvFileId: await storePdf(),
        cvContent: 'Placeholder CV text',
      }),
      interviewId: await ctx.db.insert('mockInterviews', {
        userId,
        company: 'general',
        question: QUESTION,
        questionCategory: 'behavioral',
        userResponse: 'Placeholder answer',
        responseMethod: 'text',
        feedbackLevel: 'honest',
        analysis: mockInterviewAnalysis,
        sessionId: 'sess-1',
        createdAt: now,
      }),
      salaryId: await ctx.db.insert('salaryAnalyses', {
        userId,
        formData: salaryFormData,
        analysis: salaryAnalysis,
        createdAt: now,
      }),
      linkedinId: await ctx.db.insert('linkedinReviews', {
        userId,
        profileData: { hasPhoto: true, hasBanner: true },
        analysis: linkedinAnalysis,
        createdAt: now,
      }),
      coverLetterId: await ctx.db.insert('coverLetters', {
        userId,
        company: 'Example',
        role: 'Engineer',
        tone: 'professional',
        locale: 'es',
        letter: 'Synthetic letter',
        keyMatches: [],
        suggestions: [],
        createdAt: now,
      }),
      fitId: await ctx.db.insert('jobFitResults', {
        userId,
        jobApplicationId,
        overallScore: 77,
        recommendation: 'apply',
        recommendationReasoning: 'Placeholder reasoning',
        dimensions: [],
        gaps: [],
        strengths: [],
        createdAt: now,
      }),
    };
  });
  return { ...users, ids };
}

type OwnerReads = Awaited<ReturnType<typeof seedOwnerReads>>;
type Reader = Pick<OwnerReads['t'], 'query'>;

const OWNER_READS: Array<{
  name: string;
  read: (caller: Reader, ids: OwnerReads['ids']) => Promise<unknown>;
  ownerSees: (ids: OwnerReads['ids']) => unknown;
  othersSee: null | [];
}> = [
  {
    name: 'cvRoasts.getById',
    read: (caller, ids) => caller.query(api.cvRoasts.getById, { id: ids.scannedRoastId }),
    ownerSees: (ids) => expect.objectContaining({ _id: ids.scannedRoastId, userId: ids.userId }),
    othersSee: null,
  },
  {
    name: 'cvRoasts.getScannedSourceFile',
    read: (caller, ids) => caller.query(api.cvRoasts.getScannedSourceFile, { id: ids.scannedRoastId }),
    ownerSees: (ids) => ({ url: ids.scannedFileUrl, contentType: 'application/pdf' }),
    othersSee: null,
  },
  {
    name: 'mockInterviews.getById',
    read: (caller, ids) => caller.query(api.mockInterviews.getById, { id: ids.interviewId }),
    ownerSees: (ids) => expect.objectContaining({ _id: ids.interviewId, userId: ids.userId }),
    othersSee: null,
  },
  {
    name: 'mockInterviews.getSession',
    read: (caller) => caller.query(api.mockInterviews.getSession, { sessionId: 'sess-1' }),
    ownerSees: (ids) => [expect.objectContaining({ id: ids.interviewId, question: QUESTION })],
    othersSee: [],
  },
  {
    name: 'mockInterviews.getByQuestion',
    read: (caller) => caller.query(api.mockInterviews.getByQuestion, { question: QUESTION }),
    ownerSees: (ids) => [expect.objectContaining({ id: ids.interviewId, score: 70 })],
    othersSee: [],
  },
  {
    name: 'salaryAnalyses.getById',
    read: (caller, ids) => caller.query(api.salaryAnalyses.getById, { id: ids.salaryId }),
    ownerSees: (ids) => expect.objectContaining({ _id: ids.salaryId, userId: ids.userId }),
    othersSee: null,
  },
  {
    name: 'linkedinReviews.getById',
    read: (caller, ids) => caller.query(api.linkedinReviews.getById, { id: ids.linkedinId }),
    ownerSees: (ids) => expect.objectContaining({ _id: ids.linkedinId, userId: ids.userId }),
    othersSee: null,
  },
  {
    name: 'coverLetters.getById',
    read: (caller, ids) => caller.query(api.coverLetters.getById, { id: ids.coverLetterId }),
    ownerSees: (ids) => expect.objectContaining({ _id: ids.coverLetterId, userId: ids.userId }),
    othersSee: null,
  },
  {
    name: 'jobFitResults.getByJobApplication',
    read: (caller, ids) =>
      caller.query(api.jobFitResults.getByJobApplication, { jobApplicationId: ids.jobApplicationId }),
    ownerSees: (ids) => expect.objectContaining({ _id: ids.fitId, overallScore: 77 }),
    othersSee: null,
  },
];

describe('feature read isolation', () => {
  it.each(OWNER_READS)(
    '$name returns the row to its owner and nothing to another user or a guest',
    async ({ read, ownerSees, othersSee }) => {
      const { t, firstUser, secondUser, ids } = await seedOwnerReads();

      expect(await read(firstUser, ids)).toEqual(ownerSees(ids));
      expect(await read(secondUser, ids)).toEqual(othersSee);
      expect(await read(t, ids)).toEqual(othersSee);
    },
  );

  it('returns no source file for a roast that has CV text', async () => {
    const { firstUser, ids } = await seedOwnerReads();

    expect(await firstUser.query(api.cvRoasts.getScannedSourceFile, { id: ids.textRoastId })).toBeNull();
  });
});
