// @vitest-environment node
/**
 * Guards the user MCP tool pipeline (src/lib/mcp/user/tools.ts):
 *   1. short run_* tools reserve quota around one inline call that also saves
 *      the result in Convex (aiJob.runSyncAndSave);
 *   2. long CV tools enqueue aiJobs and finalize through get_ai_job_result;
 *   3. completed/error funnel events reflect generation plus persistence;
 *   4. the run_* tool set maps 1:1 to the quota-bearing featureTableMap keys, so
 *      a new feature can't silently ship without a matching MCP tool (or vice-versa).
 *
 * The Convex client is mocked, so no Convex/Anthropic runtime is needed  -  we
 * assert the orchestration (which refs are called, in what order, with quota).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the generated Convex api/internal with unique string tokens per ref so the
// fake client can assert which function each call targeted.
vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    aiUsageReservations: {
      reserve: 'aiUsageReservations:reserve',
      release: 'aiUsageReservations:release',
    },
    aiJobs: { create: 'aiJobs:create' },
    billing: { getMyEntitlements: 'billing:getMyEntitlements' },
    salaryAnalyses: { getMyRecent: 'salaryAnalyses:getMyRecent' },
    linkedinReviews: { getMyRecent: 'linkedinReviews:getMyRecent' },
    coverLetters: { getMyRecent: 'coverLetters:getMyRecent' },
    cvRoasts: { getById: 'cvRoasts:getById', getMyRecent: 'cvRoasts:getMyRecent' },
    resumeDocuments: { getMyRecent: 'resumeDocuments:getMyRecent', getById: 'resumeDocuments:getById' },
    jobApplications: {
      create: 'jobApplications:create',
      updateStatus: 'jobApplications:updateStatus',
      update: 'jobApplications:update',
      setInterviewDates: 'jobApplications:setInterviewDates',
      getById: 'jobApplications:getById',
      getMyPending: 'jobApplications:getMyPending',
      getMyJobs: 'jobApplications:getMyJobs',
      getMyRecent: 'jobApplications:getMyRecent',
    },
    mockInterviews: { getMyRecent: 'mockInterviews:getMyRecent' },
    networkingContacts: {
      list: 'networkingContacts:list',
      create: 'networkingContacts:create',
      update: 'networkingContacts:update',
    },
    onboarding: { getMyProfile: 'onboarding:getMyProfile' },
    selfMaps: { getLatest: 'selfMaps:getLatest' },
    featureEvents: { track: 'featureEvents:track' },
  },
  internal: {
    aiJob: { runSyncAndSave: 'aiJob:runSyncAndSave' },
    aiJobs: {
      getMcpJob: 'aiJobs:getMcpJob',
      finalizeMcpJob: 'aiJobs:finalizeMcpJob',
    },
    // The legacy Resume Builder save is internal; the MCP calls it through the user client.
    generatedResumes: { saveFromJobForUser: 'generatedResumes:saveFromJobForUser' },
  },
}));

const oauthMocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: (client: typeof fakeClient, ref: string, args: unknown) => client.action(ref, args),
  callInternalQuery: (ref: string, args: unknown) => oauthMocks.query(ref, args),
  callInternalMutation: (ref: string, args: unknown) => oauthMocks.mutation(ref, args),
}));

const fakeClient = {
  query: vi.fn(),
  mutation: vi.fn(),
  action: vi.fn(),
};

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import { featureTableMap } from '../../../../convex/lib/billingHelpers';
import { modelForTier } from '@/lib/constants/ai-models';
import * as harness from '../../../helpers/mcp-tool-harness';

type Handler = (input: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

const collectTools = () =>
  harness.collectTools<Handler>((server) => registerUserFeatureTools(server, harness.fakePrincipal(fakeClient)));
const mutationArgs = (ref: string) => harness.mutationArgs(fakeClient, ref);

/** What an inline run_* tool sent to `aiJob.runSyncAndSave`. */
const syncRun = () =>
  fakeClient.action.mock.calls[0][1] as {
    params: { systemPrompt: string; userMessage: string; salaryContext?: Record<string, unknown> };
    persistContext: Record<string, unknown>;
  };

/** `runSyncAndSave`'s answer: the row id and what the row stores. */
const saved = (result: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  result,
  modelUsed: 'gpt-6-luna',
  resultId: 'row_1',
  ...extra,
});

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  fakeClient.action.mockReset();
  oauthMocks.query.mockReset();
  oauthMocks.mutation.mockReset();
  oauthMocks.mutation.mockResolvedValue(true);
  fakeClient.mutation.mockImplementation(async (ref: string) => {
    if (ref === 'aiUsageReservations:reserve') {
      return { reservationId: 'reservation_1', modelTier: 'haiku' };
    }
    if (ref === 'aiJobs:create') return 'async_job_1';
    return `${ref}:result`;
  });
});

describe('asynchronous CV MCP jobs', () => {
  const cvAnalysis = {
    atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
    overallScore: 70,
    percentile: 'competitive',
    sixSecondVerdict: 'Clear',
    sections: [],
    hardTruths: [],
    quickWins: [],
    recruiterPerspective: 'Solid',
  };

  it('enqueues CV Roast instead of holding an inline Claude request open', async () => {
    fakeClient.query.mockResolvedValue({ modelTier: 'haiku' });

    const result = await collectTools().get('run_cv_roast')!({
      cvContent: 'Synthetic CV',
      brutalityLevel: 'savage',
      targetRole: 'Program Manager',
      company: 'Acme',
      jobDescription: 'Permanent on-site role managing a team.',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    expect(fakeClient.action).not.toHaveBeenCalled();
    expect(fakeClient.mutation).toHaveBeenCalledWith(
      'aiJobs:create',
      expect.objectContaining({
        type: 'cvRoast',
        // Whatever the low tier runs: the point of the assertion is that the MCP
        // tool enqueues a job for the caller's tier, not which vendor serves it.
        model: modelForTier('haiku'),
        mcpContext: expect.stringContaining('"feature":"cvRoast"'),
      }),
    );
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiUsageReservations:reserve', expect.anything());
    // completeJob persists the roast from this context; the MCP never saves it.
    expect(mutationArgs('aiJobs:create').persistContext).toMatchObject({
      feature: 'cvRoast',
      cvContent: 'Synthetic CV',
      company: 'Acme',
      locale: 'es',
    });
    expect(JSON.parse(mutationArgs('aiJobs:create').mcpContext as string)).toMatchObject({
      feature: 'cvRoast',
      company: 'Acme',
      jobDescription: 'Permanent on-site role managing a team.',
    });
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      jobId: 'async_job_1',
      status: 'pending',
      nextTool: 'get_ai_job_result',
    });
  });

  it('returns processing state without persisting prematurely', async () => {
    oauthMocks.query.mockResolvedValue({
      status: 'processing',
      type: 'cvRoast',
      mcpContext: JSON.stringify({
        version: 1,
        feature: 'cvRoast',
        cvContent: 'Synthetic CV',
        brutalityLevel: 'savage',
      }),
    });

    const result = await collectTools().get('get_ai_job_result')!({ jobId: 'async_job_1' });

    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      jobId: 'async_job_1',
      status: 'processing',
    });
    expect(oauthMocks.mutation).not.toHaveBeenCalled();
  });

  it('reports the CV Roast completeJob persisted and binds it to the AI job', async () => {
    oauthMocks.query.mockResolvedValue({
      status: 'completed',
      type: 'cvRoast',
      result: cvAnalysis,
      modelUsed: 'claude-sonnet-5',
      resultId: 'roast_1',
      mcpContext: JSON.stringify({
        version: 1,
        feature: 'cvRoast',
        cvContent: 'Synthetic CV',
        brutalityLevel: 'savage',
      }),
    });

    const result = await collectTools().get('get_ai_job_result')!({ jobId: 'async_job_1' });

    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalledWith(expect.stringMatching(/^cvRoasts:/), expect.anything());
    expect(oauthMocks.mutation).toHaveBeenCalledWith('aiJobs:finalizeMcpJob', {
      jobId: 'async_job_1',
      userId: 'user_123',
      resultId: 'roast_1',
    });
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      jobId: 'async_job_1',
      status: 'completed',
      id: 'roast_1',
    });
  });

  it('passes persisted target-job context into Resume Builder', async () => {
    fakeClient.query.mockResolvedValue({
      cvContent: 'Objective: seeking freelance remote work.',
      targetRole: 'Program Manager',
      company: 'Acme',
      jobDescription: 'Permanent on-site role managing a team.',
      analysis: cvAnalysis,
    });

    const result = await collectTools().get('run_resume_builder')!({
      roastId: 'roast_1',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    expect(mutationArgs('aiJobs:create')).toMatchObject({
      type: 'resumeBuilder',
      mcpContext: expect.stringContaining('"roastId":"roast_1"'),
    });
    expect(mutationArgs('aiJobs:create').userMessage).toContain('TARGET_JOB_CONTEXT');
    expect(mutationArgs('aiJobs:create').userMessage).toContain('Permanent on-site role managing a team.');
  });

  it('persists Resume Builder once and returns the same result across completed polls', async () => {
    const resumeResult = {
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
    const completedJob = {
      status: 'completed',
      type: 'resumeBuilder',
      result: resumeResult,
      modelUsed: 'claude-sonnet-5',
      mcpContext: JSON.stringify({
        version: 1,
        feature: 'resumeBuilder',
        roastId: 'roast_1',
        locale: 'es',
      }),
    };
    oauthMocks.query
      .mockResolvedValueOnce(completedJob)
      .mockResolvedValueOnce({ ...completedJob, mcpResultId: 'resume_1' });
    oauthMocks.mutation.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    fakeClient.mutation.mockImplementation(async (ref: string) => {
      if (ref === 'generatedResumes:saveFromJobForUser') return 'resume_1';
      return null;
    });

    const handler = collectTools().get('get_ai_job_result')!;
    const first = await handler({ jobId: 'resume_job_1' });
    const second = await handler({ jobId: 'resume_job_1' });

    expect(fakeClient.mutation).toHaveBeenCalledWith(
      'generatedResumes:saveFromJobForUser',
      expect.objectContaining({
        roastId: 'roast_1',
        aiJobId: 'resume_job_1',
        locale: 'es',
      }),
    );
    expect(
      fakeClient.mutation.mock.calls.filter((call) => call[0] === 'generatedResumes:saveFromJobForUser'),
    ).toHaveLength(1);
    expect(JSON.parse(first.content[0].text)).toEqual(JSON.parse(second.content[0].text));
    expect(JSON.parse(second.content[0].text)).toMatchObject({
      jobId: 'resume_job_1',
      status: 'completed',
      id: 'resume_1',
      ...resumeResult,
    });
  });
});

describe('run_salary_analysis quota pipeline', () => {
  const validInput = {
    role: 'Backend Engineer',
    location: 'London',
    yearsExperience: 5,
    level: 'senior',
    workMode: 'hybrid',
    countryCode: 'GB',
    currencyCode: 'GBP',
    payPeriod: 'monthly',
    currentSalary: 5_500,
    locale: 'en',
  };
  const salaryResult = {
    baseRange: { low: 5_000, median: 6_000, high: 7_000 },
    totalCompRange: { low: 6_500, high: 9_000 },
    byCompanyType: [],
    negotiationTips: [],
    marketContext: 'Market context',
    narrative: 'Negotiation narrative',
    disclaimer: 'Estimate only',
  };

  it('runs and saves the analysis in one Convex call, inside the quota reservation', async () => {
    fakeClient.action.mockResolvedValue(saved(salaryResult));

    const tools = collectTools();
    const result = await tools.get('run_salary_analysis')!(validInput);

    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('aiUsageReservations:reserve', { feature: 'salary' });
    expect(fakeClient.action).toHaveBeenCalledTimes(1);
    expect(fakeClient.action).toHaveBeenCalledWith('aiJob:runSyncAndSave', expect.anything());
    // The form data the row stores travels as the call's salaryContext.
    expect(syncRun().params.salaryContext).toMatchObject({
      countryCode: 'GB',
      currencyCode: 'GBP',
      payPeriod: 'monthly',
      currentSalary: 5_500,
      locale: 'en',
    });
    expect(syncRun().persistContext).toEqual({ feature: 'salary', locale: 'en' });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ id: 'row_1', analysis: salaryResult });
    expect(JSON.stringify(result)).toContain('\\"currencyCode\\": \\"GBP\\"');
    expect(JSON.stringify(result)).toContain('£5,000/month');
    expect(JSON.stringify(result)).toContain('£6,500/month');
    expect(fakeClient.mutation.mock.calls.map((call) => call[0])).toEqual([
      'aiUsageReservations:reserve',
      'featureEvents:track',
      'featureEvents:track',
      'aiUsageReservations:release',
    ]);
    expect(fakeClient.mutation.mock.calls[1][1]).toMatchObject({ event: 'started' });
    expect(fakeClient.mutation.mock.calls[2][1]).toMatchObject({ event: 'completed' });
  });

  it('returns the localized limit error without a Claude call when quota is spent', async () => {
    fakeClient.mutation.mockImplementation(async (ref: string) => {
      if (ref === 'aiUsageReservations:reserve') {
        throw new Error('Has alcanzado tu límite de usos para esta herramienta.');
      }
      return null;
    });

    const tools = collectTools();
    const result = await tools.get('run_salary_analysis')!(validInput);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('límite');
    expect(fakeClient.action).not.toHaveBeenCalled();
    expect(fakeClient.mutation).toHaveBeenCalledTimes(1);
  });

  it('records error and releases quota when the run or its save fails', async () => {
    fakeClient.action.mockRejectedValue(new Error('save failed'));

    const result = await collectTools().get('run_salary_analysis')!(validInput);

    expect(result.isError).toBe(true);
    const eventCalls = fakeClient.mutation.mock.calls
      .filter((call) => call[0] === 'featureEvents:track')
      .map((call) => (call[1] as { event: string }).event);
    expect(eventCalls).toEqual(['started', 'error']);
    expect(fakeClient.mutation).toHaveBeenCalledWith('aiUsageReservations:release', {
      reservationId: 'reservation_1',
    });
  });

  it('derives the local currency for a market and returns localized display values', async () => {
    fakeClient.action.mockResolvedValue(
      saved({
        ...salaryResult,
        baseRange: { low: 100, median: 120.5, high: 140 },
        totalCompRange: { low: 130, high: 175 },
      }),
    );

    const result = await collectTools().get('run_salary_analysis')!({
      ...validInput,
      location: 'Zurich',
      countryCode: 'CH',
      currencyCode: undefined,
      payPeriod: 'hourly',
      currentSalary: 110,
      locale: 'fr',
    });

    expect(result.isError).not.toBe(true);
    expect(syncRun().params.salaryContext).toMatchObject({
      countryCode: 'CH',
      currencyCode: 'CHF',
      payPeriod: 'hourly',
      currentSalary: 110,
      locale: 'fr',
    });
    expect(JSON.stringify(result)).toContain('\\"currencyCode\\": \\"CHF\\"');
    expect(JSON.stringify(result)).toContain('/heure');
  });

  it('accepts an omitted location and persists an empty local refinement', async () => {
    fakeClient.action.mockResolvedValue(saved(salaryResult));
    const { location: _location, ...inputWithoutLocation } = validInput;

    const result = await collectTools().get('run_salary_analysis')!(inputWithoutLocation);

    expect(result.isError).not.toBe(true);
    expect(syncRun().params.salaryContext).toMatchObject({ location: '', countryCode: 'GB', currencyCode: 'GBP' });
  });

  it('rejects an invalid market/currency combination before reserving quota', async () => {
    const result = await collectTools().get('run_salary_analysis')!({
      ...validInput,
      countryCode: 'US',
      currencyCode: 'EUR',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('not supported');
    expect(fakeClient.action).not.toHaveBeenCalled();
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('run_mock_interview hands over the voice interview', () => {
  it('returns the link to the voice interview and spends nothing', async () => {
    const tools = collectTools();
    const result = await tools.get('run_mock_interview')!({ jobApplicationId: 'abc123', locale: 'en' });

    expect(result.isError).not.toBe(true);
    const payload = JSON.parse(result.content[0].text) as { voiceOnly: boolean; url: string };
    expect(payload.voiceOnly).toBe(true);
    expect(payload.url).toMatch(/\/en\/mock-interview\?jobId=abc123$/);
    expect(fakeClient.action).not.toHaveBeenCalled();
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('run_linkedin_review', () => {
  it('saves a text-only review and returns what Convex stored', async () => {
    // Convex prepared and (for a Free-plan account) cut it before storing.
    const stored = {
      overallScore: 60,
      sevenSecondVerdict: '',
      quickWins: [{ action: 'P1', time: '5 min', impact: 'high' }],
      freePreview: { lockedCount: 4 },
    };
    fakeClient.action.mockResolvedValue(saved(stored));

    const result = await collectTools().get('run_linkedin_review')!({
      profileText: 'x'.repeat(60),
      targetRole: 'Backend Engineer',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    expect(syncRun().persistContext).toEqual({
      feature: 'linkedin',
      hasImages: false,
      profileText: 'x'.repeat(60),
      targetRole: 'Backend Engineer',
      locale: 'es',
    });
    expect(JSON.parse(result.content[0].text)).toEqual({ id: 'row_1', analysis: stored });
  });
});

describe('run_job_fit creates the jobApplication only after quota passes', () => {
  it('does NOT create a jobApplication when quota is already spent', async () => {
    fakeClient.mutation.mockImplementation(async (ref: string) => {
      if (ref === 'aiUsageReservations:reserve') {
        throw new Error('Has alcanzado tu límite de usos para esta herramienta.');
      }
      return null;
    });

    const tools = collectTools();
    const result = await tools.get('run_job_fit')!({
      company: 'Acme',
      role: 'SWE',
      jobDescription: 'Build things',
      candidateProfile: 'Backend engineer with ten years of Java and AWS experience.',
      locale: 'es',
    });

    expect(result.isError).toBe(true);
    expect(fakeClient.action).not.toHaveBeenCalled();
  });

  it.each([
    { saved: 'no saved CV', roasts: [], cvContent: null },
    // Whitespace is not a CV: scoring it would still spend a jobFit use.
    { saved: 'a saved CV that is only whitespace', roasts: [{ id: 'roast_1' }], cvContent: ' \n\t ' },
  ])(
    'requires a CV before reserving quota, even with an onboarding profile ($saved)',
    async ({ roasts, cvContent }) => {
      fakeClient.query.mockImplementation(async (ref: string) => {
        if (ref === 'onboarding:getMyProfile') return { summary: 'Backend engineer.' };
        if (ref === 'resumeDocuments:getMyRecent') return [];
        if (ref === 'cvRoasts:getMyRecent') return roasts;
        if (ref === 'cvRoasts:getById') return { cvContent };
        return null;
      });

      const result = await collectTools().get('run_job_fit')!({
        company: 'Acme',
        role: 'SWE',
        jobDescription: 'Build things',
        locale: 'es',
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('No CV found');
      expect(fakeClient.mutation).not.toHaveBeenCalled();
      expect(fakeClient.action).not.toHaveBeenCalled();
    },
  );

  it('scores the saved CV with the profile as context and persists the job plus result atomically', async () => {
    fakeClient.query.mockImplementation(async (ref: string) => {
      if (ref === 'onboarding:getMyProfile') {
        return {
          summary: 'Backend engineer focused on distributed systems.',
          structuredProfile: { keySkills: ['Java', 'AWS'], yearsOfExperience: 8 },
        };
      }
      if (ref === 'resumeDocuments:getMyRecent') return [];
      if (ref === 'cvRoasts:getMyRecent') return [{ id: 'roast_1' }];
      if (ref === 'cvRoasts:getById') return { cvContent: 'Saved CV: eight years of Java on AWS.' };
      return null;
    });
    const fit = {
      overallScore: 82,
      recommendation: 'apply',
      recommendationReasoning: 'Strong fit',
      dimensions: [],
      gaps: [],
      strengths: ['Java'],
    };
    fakeClient.action.mockResolvedValue(saved(fit, { jobApplicationId: 'job_new' }));

    const result = await collectTools().get('run_job_fit')!({
      company: 'Acme',
      role: 'SWE',
      jobDescription: 'Build distributed Java services',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('onboarding:getMyProfile', {});
    const params = fakeClient.action.mock.calls[0][1].params;
    expect(params.systemPrompt).toContain('Java');
    expect(params.userMessage).toContain('CANDIDATE_CV');
    expect(params.userMessage).toContain('eight years of Java on AWS');
    // Convex creates the application with the fit, in one transaction.
    expect(syncRun().persistContext).toEqual({
      feature: 'jobFit',
      newApplication: { company: 'Acme', role: 'SWE', jobDescription: 'Build distributed Java services' },
    });
    expect(JSON.parse(result.content[0].text)).toEqual({ id: 'row_1', jobApplicationId: 'job_new', ...fit });
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('jobApplications:create', expect.anything());
  });

  it('scores culture and pay against the Self Mapping preferences, like the web route', async () => {
    fakeClient.query.mockImplementation(async (ref: string) => {
      if (ref === 'selfMaps:getLatest') {
        return {
          preferences: {
            wants: 'Producto',
            avoid: 'Turnos',
            workMode: 'hybrid',
            targetSalary: 40000,
            currencyCode: 'EUR',
          },
        };
      }
      if (ref === 'resumeDocuments:getMyRecent') return [];
      if (ref === 'cvRoasts:getMyRecent') return [{ id: 'roast_1' }];
      if (ref === 'cvRoasts:getById') return { cvContent: 'Saved CV: eight years of Java on AWS.' };
      return null;
    });
    fakeClient.action.mockResolvedValue(
      saved(
        {
          overallScore: 70,
          recommendation: 'apply',
          recommendationReasoning: 'ok',
          dimensions: [],
          gaps: [],
          strengths: [],
        },
        { jobApplicationId: 'job_new' },
      ),
    );

    await collectTools().get('run_job_fit')!({
      company: 'Acme',
      role: 'SWE',
      jobDescription: 'Build Java services',
      locale: 'es',
    });

    const params = fakeClient.action.mock.calls[0][1].params;
    expect(params.userMessage).toContain('USER_PREFERENCES');
    expect(params.userMessage).toContain('targetSalary (annual gross): 40000');
  });
});

describe('job tracker tools (no quota)', () => {
  it('add_job_application creates a job without any Claude call or quota check', async () => {
    fakeClient.mutation.mockResolvedValue('job_app_1');
    const tools = collectTools();
    const result = await tools.get('add_job_application')!({
      company: 'Acme',
      role: 'Staff Engineer',
      status: 'saved',
    });

    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith(
      'jobApplications:create',
      expect.objectContaining({
        company: 'Acme',
        role: 'Staff Engineer',
        status: 'saved',
      }),
    );
    // Pure tracker action: no entitlements pre-check and no model call.
    expect(fakeClient.query).not.toHaveBeenCalled();
    expect(fakeClient.action).not.toHaveBeenCalled();
  });

  it('update_job_application_status records the referral flag through update', async () => {
    const tools = collectTools();
    await tools.get('update_job_application_status')!({ id: 'job_app_1', status: 'applied', referral: true });

    expect(fakeClient.mutation).toHaveBeenCalledWith('jobApplications:update', {
      id: 'job_app_1',
      status: 'applied',
      referral: true,
    });
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('jobApplications:updateStatus', expect.anything());
  });
});

describe('update_job_application (full write)', () => {
  it('edits notes, contact, next action, dates and close reason in one update call', async () => {
    fakeClient.query.mockResolvedValue({ _id: 'job_app_1', company: 'Acme', nextAction: 'Enviar la prueba' });
    const tools = collectTools();
    const result = await tools.get('update_job_application')!({
      id: 'job_app_1',
      notes: 'Le gustó mi portfolio',
      channel: 'headhunter',
      referredBy: 'Ana López',
      contact: { name: 'Marta Ruiz', role: 'Tech Recruiter', linkedinUrl: 'https://www.linkedin.com/in/marta' },
      lastInteractionAt: '2026-10-20',
      nextAction: 'Enviar la prueba',
      nextActionDueAt: '2026-10-28T18:00:00+02:00',
      closeReason: 'Salario bajo',
      closedBy: 'me',
      status: 'rejected',
    });

    expect(result.isError).not.toBe(true);
    expect(mutationArgs('jobApplications:update')).toEqual({
      id: 'job_app_1',
      notes: 'Le gustó mi portfolio',
      channel: 'headhunter',
      referredBy: 'Ana López',
      contact: { name: 'Marta Ruiz', role: 'Tech Recruiter', linkedinUrl: 'https://www.linkedin.com/in/marta' },
      lastInteractionAt: Date.UTC(2026, 9, 20),
      nextAction: 'Enviar la prueba',
      nextActionDueAt: Date.UTC(2026, 9, 28, 16),
      closeReason: 'Salario bajo',
      closedBy: 'me',
      status: 'rejected',
    });
    // Returns the stored application so the agent can confirm what changed.
    expect(fakeClient.query).toHaveBeenCalledWith('jobApplications:getById', { id: 'job_app_1' });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ nextAction: 'Enviar la prueba' });
  });

  it('clears the fields sent as null', async () => {
    fakeClient.query.mockResolvedValue({ _id: 'job_app_1' });
    const tools = collectTools();
    await tools.get('update_job_application')!({
      id: 'job_app_1',
      nextAction: null,
      nextActionDueAt: null,
      contact: null,
    });

    expect(mutationArgs('jobApplications:update')).toEqual({
      id: 'job_app_1',
      clear: ['contact', 'nextAction', 'nextActionDueAt'],
    });
  });

  it('sends the interview dates in the same update call', async () => {
    fakeClient.query.mockResolvedValue({ _id: 'job_app_1' });
    const tools = collectTools();
    await tools.get('update_job_application')!({
      id: 'job_app_1',
      notes: 'x',
      interviewDates: ['2026-10-30T10:00:00Z'],
    });

    expect(mutationArgs('jobApplications:update')).toEqual({
      id: 'job_app_1',
      notes: 'x',
      interviewDates: [Date.UTC(2026, 9, 30, 10)],
    });
    expect(fakeClient.mutation).toHaveBeenCalledTimes(1);
  });

  it('removes every interview date when sent null', async () => {
    fakeClient.query.mockResolvedValue({ _id: 'job_app_1' });
    const tools = collectTools();
    await tools.get('update_job_application')!({ id: 'job_app_1', interviewDates: null });

    expect(mutationArgs('jobApplications:update')).toEqual({ id: 'job_app_1', interviewDates: [] });
  });

  it.each(['next Tuesday', '2026-02-31', '2026-13-01'])(
    'rejects the date %s without writing anything',
    async (date) => {
      const tools = collectTools();
      const result = await tools.get('update_job_application')!({ id: 'job_app_1', nextActionDueAt: date });

      expect(result.isError).toBe(true);
      expect(fakeClient.mutation).not.toHaveBeenCalled();
    },
  );

  it('refuses a call that changes nothing', async () => {
    const tools = collectTools();
    const result = await tools.get('update_job_application')!({ id: 'job_app_1' });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('add_job_application passes the live-tracker fields through', async () => {
    fakeClient.mutation.mockResolvedValue('job_app_2');
    const tools = collectTools();
    await tools.get('add_job_application')!({
      company: 'Acme',
      role: 'Analyst',
      status: 'applied',
      channel: 'easy_apply',
      nextAction: 'Escribir al recruiter',
      nextActionDueAt: '2026-10-28',
    });

    expect(mutationArgs('jobApplications:create')).toMatchObject({
      channel: 'easy_apply',
      nextAction: 'Escribir al recruiter',
      nextActionDueAt: Date.UTC(2026, 9, 28),
    });
  });
});

describe('get_my_pending_today', () => {
  it('lists the pending items with a suggestion for each, read-only and free', async () => {
    fakeClient.query.mockResolvedValue([
      { kind: 'next_action_due', jobId: 'j1', company: 'Acme', role: 'Analyst', action: 'Enviar prueba', at: 1 },
      { kind: 'follow_up', jobId: 'j2', company: 'Beta', role: 'Analyst', contactName: 'Marta', days: 8 },
    ]);
    const tools = collectTools();
    const result = await tools.get('get_my_pending_today')!({});

    expect(fakeClient.query).toHaveBeenCalledWith('jobApplications:getMyPending', {});
    const body = JSON.parse(result.content[0].text);
    expect(body.count).toBe(2);
    expect(body.items[0]).toMatchObject({ kind: 'next_action_due', company: 'Acme', dueAt: new Date(1).toISOString() });
    expect(body.items[1].suggestion).toContain('Marta');
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('networking contact tools', () => {
  it('adds a contact, edits it with null clearing, and lists them', async () => {
    fakeClient.mutation.mockResolvedValue('contact_1');
    fakeClient.query.mockResolvedValue([{ _id: 'contact_1', name: 'Ana' }]);
    const tools = collectTools();

    await tools.get('add_networking_contact')!({ name: 'Ana', company: 'Acme', canRefer: true });
    expect(mutationArgs('networkingContacts:create')).toEqual({ name: 'Ana', company: 'Acme', canRefer: true });

    await tools.get('update_networking_contact')!({
      id: 'contact_1',
      role: 'Data Lead',
      notes: null,
      lastInteractionAt: '2026-10-20',
    });
    expect(mutationArgs('networkingContacts:update')).toEqual({
      id: 'contact_1',
      role: 'Data Lead',
      lastInteractionAt: Date.UTC(2026, 9, 20),
      clear: ['notes'],
    });

    const listed = await tools.get('list_my_networking_contacts')!({});
    expect(JSON.parse(listed.content[0].text)).toEqual([{ _id: 'contact_1', name: 'Ana' }]);
  });

  it('links a contact as referrer through update_job_application', async () => {
    fakeClient.query.mockResolvedValue({ _id: 'job_app_1' });
    const tools = collectTools();
    await tools.get('update_job_application')!({ id: 'job_app_1', referredByContactId: 'contact_1' });
    expect(mutationArgs('jobApplications:update')).toEqual({ id: 'job_app_1', referredByContactId: 'contact_1' });
  });
});

// ─── parity with the web routes: profile context and job application ────────

const PROFILE = {
  summary: 'Synthetic profile: data engineer.',
  structuredProfile: { keySkills: ['dbt', 'Airflow'], yearsOfExperience: 6 },
};
const APPLICATION = {
  _id: 'job_1',
  company: 'Acme',
  role: 'Data Engineer',
  jobDescription: 'Build pipelines with dbt and Airflow.',
  location: 'Madrid',
};

/** Queries as the web routes see them: a profile, one tracked application, a saved CV. */
function withProfileAndApplication(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    'onboarding:getMyProfile': PROFILE,
    'jobApplications:getById': APPLICATION,
    'billing:getMyEntitlements': { modelTier: 'haiku' },
    'resumeDocuments:getMyRecent': [],
    'cvRoasts:getMyRecent': [{ id: 'roast_1' }],
    'cvRoasts:getById': { cvContent: 'Synthetic CV: six years of SQL and dbt.' },
    ...overrides,
  };
  fakeClient.query.mockImplementation(async (ref: string) => (ref in values ? values[ref] : null));
}

const runSyncParams = () => syncRun().params;

describe('AI tools use the onboarding profile and attach to an application, like the web', () => {
  const salaryInput = {
    role: 'Data Engineer',
    yearsExperience: 6,
    level: 'senior',
    workMode: 'hybrid',
    countryCode: 'ES',
    payPeriod: 'annual',
    locale: 'es',
  };
  const salaryResult = {
    baseRange: { low: 40_000, median: 45_000, high: 50_000 },
    totalCompRange: { low: 42_000, high: 55_000 },
    byCompanyType: [],
    negotiationTips: [],
    marketContext: '',
    narrative: '',
    disclaimer: '',
  };

  it('run_salary_analysis sends the profile block and saves on the application', async () => {
    withProfileAndApplication();
    fakeClient.action.mockResolvedValue(saved(salaryResult));

    const result = await collectTools().get('run_salary_analysis')!({ ...salaryInput, jobApplicationId: 'job_1' });

    expect(result.isError).not.toBe(true);
    expect(runSyncParams().systemPrompt).toContain('Airflow');
    expect(syncRun().persistContext).toMatchObject({ feature: 'salary', jobApplicationId: 'job_1' });
  });

  it('refuses an application that is not the caller own before reserving quota', async () => {
    withProfileAndApplication({ 'jobApplications:getById': null });

    const result = await collectTools().get('run_salary_analysis')!({ ...salaryInput, jobApplicationId: 'job_x' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Job application not found');
    expect(fakeClient.mutation).not.toHaveBeenCalled();
    expect(fakeClient.action).not.toHaveBeenCalled();
  });

  it('run_cover_letter sends the profile block and saves on the application', async () => {
    withProfileAndApplication();
    fakeClient.action.mockResolvedValue(saved({ letter: 'Dear Acme', keyMatches: [], suggestions: [] }));

    const result = await collectTools().get('run_cover_letter')!({
      company: 'Acme',
      role: 'Data Engineer',
      tone: 'professional',
      locale: 'es',
      jobApplicationId: 'job_1',
    });

    expect(result.isError).not.toBe(true);
    expect(runSyncParams().systemPrompt).toContain('Airflow');
    expect(syncRun().persistContext).toMatchObject({
      feature: 'coverLetter',
      jobApplicationId: 'job_1',
      company: 'Acme',
    });
    expect(JSON.parse(result.content[0].text)).toEqual({
      id: 'row_1',
      letter: 'Dear Acme',
      keyMatches: [],
      suggestions: [],
    });
  });

  it('run_linkedin_review sends the profile block', async () => {
    withProfileAndApplication();
    fakeClient.action.mockResolvedValue(saved({ overallScore: 60, quickWins: [] }));

    const result = await collectTools().get('run_linkedin_review')!({ profileText: 'x'.repeat(60), locale: 'es' });

    expect(result.isError).not.toBe(true);
    expect(runSyncParams().systemPrompt).toContain('Airflow');
  });

  it('run_cv_roast sends the profile and confirmed facts and persists on the application', async () => {
    withProfileAndApplication();

    const result = await collectTools().get('run_cv_roast')!({
      cvContent: 'Synthetic CV',
      brutalityLevel: 'honest',
      locale: 'es',
      jobApplicationId: 'job_1',
    });

    expect(result.isError).not.toBe(true);
    const job = mutationArgs('aiJobs:create') as { systemPrompt: string; userMessage: string; persistContext: unknown };
    expect(job.systemPrompt).toContain('Airflow');
    expect(job.userMessage).toContain('USER_CONFIRMED_FACTS');
    expect(job.persistContext).toMatchObject({ feature: 'cvRoast', jobApplicationId: 'job_1' });
  });

  it('run_job_fit scores an existing application with its own posting and does not create another', async () => {
    withProfileAndApplication();
    fakeClient.action.mockResolvedValue(
      saved({
        overallScore: 75,
        recommendation: 'apply',
        recommendationReasoning: 'ok',
        dimensions: [],
        gaps: [],
        strengths: [],
      }),
    );

    const result = await collectTools().get('run_job_fit')!({ jobApplicationId: 'job_1', locale: 'es' });

    expect(result.isError).not.toBe(true);
    expect(runSyncParams().userMessage).toContain('dbt and Airflow');
    expect(runSyncParams().userMessage).toContain('Madrid');
    expect(syncRun().persistContext).toEqual({ feature: 'jobFit', jobApplicationId: 'job_1' });
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      id: 'row_1',
      jobApplicationId: 'job_1',
      overallScore: 75,
    });
  });

  it('run_job_fit on an application scores its saved CV and ignores a passed candidateProfile, like /api/job-fit', async () => {
    withProfileAndApplication();
    fakeClient.action.mockResolvedValue(
      saved({
        overallScore: 75,
        recommendation: 'apply',
        recommendationReasoning: 'ok',
        dimensions: [],
        gaps: [],
        strengths: [],
      }),
    );

    const result = await collectTools().get('run_job_fit')!({
      jobApplicationId: 'job_1',
      candidateProfile: 'Pasted CV that must not replace the saved one: ten years of COBOL mainframes.',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    expect(runSyncParams().userMessage).toContain('six years of SQL and dbt');
    expect(runSyncParams().userMessage).not.toContain('COBOL');
  });

  it('run_job_fit refuses an unknown application before reserving quota', async () => {
    withProfileAndApplication({ 'jobApplications:getById': null });

    const result = await collectTools().get('run_job_fit')!({ jobApplicationId: 'job_x', locale: 'es' });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('run_job_fit without an application needs company, role and posting', async () => {
    const result = await collectTools().get('run_job_fit')!({ company: 'Acme', locale: 'es' });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('user MCP tool ↔ feature drift', () => {
  it('registers exactly one run_* tool per quota-bearing feature', () => {
    const tools = collectTools();
    const runTools = [...tools.keys()].filter((n) => n.startsWith('run_')).sort();

    // One run_* tool per featureTableMap key. If a feature is added/removed,
    // this fails until the tool set is updated in lockstep.
    const expected = [
      'run_cover_letter',
      'run_cv_roast',
      'run_job_fit',
      'run_linkedin_review',
      'run_mock_interview',
      'run_resume_builder',
      'run_salary_analysis',
      'run_self_mapping',
    ];
    expect(runTools).toEqual(expected);
    expect(runTools.length).toBe(Object.keys(featureTableMap).length);
  });
});
