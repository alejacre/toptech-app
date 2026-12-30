// @vitest-environment node
/**
 * Job search over the user MCP: profile and onboarding, the "Tu búsqueda" home,
 * job posting extraction and the tracker actions the web has. Convex is
 * mocked; the assertions are on which refs run with what args, which is the
 * contract that keeps these tools on the web's own functions.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

const { callInternalQuery, callInternalMutation, checkUserRouteBudget, assertPublic } = vi.hoisted(() => ({
  callInternalQuery: vi.fn(),
  callInternalMutation: vi.fn(),
  checkUserRouteBudget: vi.fn(),
  assertPublic: vi.fn(),
}));

vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: vi.fn(),
  callInternalQuery,
  callInternalMutation,
}));
vi.mock('@/lib/api/with-rate-limit', () => ({ checkRateLimit: vi.fn(), checkUserRouteBudget }));
vi.mock('@/lib/server/public-address', async (importOriginal) => ({
  isSafeUrl: (await importOriginal<typeof import('@/lib/server/public-address')>()).isSafeUrl,
  assertResolvesToPublicAddress: assertPublic,
  UnsafeHostError: class UnsafeHostError extends Error {},
}));

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: () => fakeClient }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: () => ({ role: 'user', userId: 'user_123' }) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn() }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';

type ToolResult = { content: Array<{ text?: string }>; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;
type Config = { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };

function collectTools() {
  const tools = new Map<string, { config: Config; handler: Handler }>();
  const stub = {
    registerTool: (name: string, config: Config, handler: Handler) => void tools.set(name, { config, handler }),
  } as never;
  registerUserFeatureTools(stub);
  return tools;
}
const tool = (name: string) => {
  const found = collectTools().get(name);
  if (!found) throw new Error(`tool ${name} is not registered`);
  return found;
};
const parse = (r: ToolResult) => JSON.parse(r.content[0]!.text as string);
const mutationCall = (ref: string) => fakeClient.mutation.mock.calls.find((c) => c[0] === ref)?.[1];

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  callInternalQuery.mockReset();
  callInternalMutation.mockReset();
  checkUserRouteBudget.mockReset().mockResolvedValue(null);
  assertPublic.mockReset().mockResolvedValue(undefined);
  process.env.CONVEX_DEPLOY_KEY = 'test-deploy-key';
  process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'test-bridge-secret';
});

afterEach(() => {
  delete process.env.CONVEX_DEPLOY_KEY;
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  vi.unstubAllGlobals();
});

describe('tracker actions', () => {
  it('delete_job_application is destructive, audited and runs the tracker remove', async () => {
    callInternalMutation.mockResolvedValue('audit_1');
    const { config, handler } = tool('delete_job_application');

    const result = await handler({ id: 'job_1' });

    expect(config.annotations?.destructiveHint).toBe(true);
    expect(callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'delete_job_application' }),
    );
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobApplications:remove', { id: 'job_1' });
    expect(parse(result)).toEqual({ id: 'job_1', deleted: true });
  });

  it('set_interview_dates replaces the dates as epoch ms, and an empty list clears them', async () => {
    const { handler } = tool('set_interview_dates');

    await handler({ id: 'job_1', dates: ['2026-11-03', '2026-11-05T10:00:00+01:00'] });
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobApplications:setInterviewDates', {
      id: 'job_1',
      dates: [Date.UTC(2026, 10, 3), Date.UTC(2026, 10, 5, 9)],
    });

    await handler({ id: 'job_1', dates: [] });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('jobApplications:setInterviewDates', {
      id: 'job_1',
      dates: [],
    });
  });

  it('set_interview_dates refuses a day that does not exist', async () => {
    const result = await tool('set_interview_dates').handler({ id: 'job_1', dates: ['2026-02-31'] });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('mark_job_application_followed_up runs the workspace mutation', async () => {
    const result = await tool('mark_job_application_followed_up').handler({ id: 'job_1' });
    expect(fakeClient.mutation).toHaveBeenCalledWith('applicationWorkspace:markFollowedUp', { id: 'job_1' });
    expect(parse(result)).toEqual({ id: 'job_1', followedUp: true });
  });
});

describe('job search home', () => {
  it('get_my_job_search_home is read-only and returns the home with the reminder setting', async () => {
    const home = { firstName: 'Ana', plan: { goals: [] }, nextAction: { key: 'roast' }, numbers: {}, followUps: [] };
    fakeClient.query.mockImplementation(async (ref: string) =>
      ref === 'jobSearch:getHome'
        ? home
        : ref === 'jobSearch:getReminderSettings'
          ? { remindersOn: false, addressSuppressed: true }
          : null,
    );
    const { config, handler } = tool('get_my_job_search_home');

    const result = await handler({});

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(parse(result)).toEqual({ ...home, remindersOn: false, addressSuppressed: true });
  });

  it('get_my_job_search_home fails clearly without a session', async () => {
    fakeClient.query.mockResolvedValue(null);
    expect((await tool('get_my_job_search_home').handler({})).isError).toBe(true);
  });

  it('dismiss_next_action hides the action the home shows', async () => {
    await tool('dismiss_next_action').handler({ key: 'followUp:job_1' });
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobSearch:dismissNextAction', { key: 'followUp:job_1' });
  });

  it('set_weekly_goals saves the goals, and reset goes back to the defaults', async () => {
    const { handler } = tool('set_weekly_goals');
    await handler({ goals: [{ type: 'applications', target: 4 }] });
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobSearch:setWeeklyGoals', {
      goals: [{ type: 'applications', target: 4 }],
    });

    await handler({ reset: true });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('jobSearch:setWeeklyGoals', { goals: null });
  });

  it('set_weekly_goals needs goals or reset', async () => {
    expect((await tool('set_weekly_goals').handler({})).isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('log_weekly_goal checks off a manual goal and returns the new count', async () => {
    fakeClient.mutation.mockResolvedValue(1);
    const result = await tool('log_weekly_goal').handler({ type: 'networking', delta: 1 });
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobSearch:logManualGoal', { type: 'networking', delta: 1 });
    expect(parse(result)).toEqual({ type: 'networking', count: 1 });
  });

  it('record_weekly_plan_progress runs the same acknowledgement as the home page', async () => {
    fakeClient.mutation.mockResolvedValue({ newlyCompleted: ['applications'], streakKept: true });
    const result = await tool('record_weekly_plan_progress').handler({});
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobSearch:ackPlanProgress', {});
    expect(parse(result)).toEqual({ newlyCompleted: ['applications'], streakKept: true });
  });

  it('set_job_search_reminders turns the reminder emails on or off', async () => {
    await tool('set_job_search_reminders').handler({ on: false });
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobSearch:setRemindersOn', { on: false });
  });

  it('set_job_search_reminders says when the address is suppressed, so "on" is never a false promise', async () => {
    fakeClient.mutation.mockImplementation(async (ref: string) =>
      ref === 'jobSearch:setRemindersOn' ? { remindersOn: true, addressSuppressed: true } : null,
    );
    const result = await tool('set_job_search_reminders').handler({ on: true });
    expect(parse(result)).toEqual({ remindersOn: true, addressSuppressed: true });
  });
});

describe('profile and onboarding', () => {
  const answers = [
    { question: 'Cuéntame tu trayectoria', response: 'Analista de datos con SQL y Python en banca.' },
    { question: '¿Qué buscas?', response: 'Un rol de Data Engineer en remoto.' },
  ];

  it('get_my_profile is read-only and joins account, onboarding status and profile', async () => {
    fakeClient.query.mockImplementation(async (ref: string) => {
      if (ref === 'users:currentUser') return { _id: 'user_123', name: 'Ana', email: 'ana@example.com', isAdmin: true };
      if (ref === 'onboarding:getOnboardingStatus') return { hasProfile: true, skippedOnboarding: false };
      if (ref === 'onboarding:getMyProfile')
        return { summary: 'Perfil', structuredProfile: { sector: 'Tech' }, rawResponses: answers, updatedAt: 1 };
      return null;
    });
    const { config, handler } = tool('get_my_profile');

    const body = parse(await handler({ locale: 'es' }));

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(body.account).toEqual({ name: 'Ana', email: 'ana@example.com' });
    expect(body.onboarding).toMatchObject({ hasProfile: true, skippedOnboarding: false });
    expect(body.profile).toEqual({ summary: 'Perfil', structuredProfile: { sector: 'Tech' }, answers, updatedAt: 1 });
  });

  it('get_my_profile gives the opening question when there is no profile yet', async () => {
    fakeClient.query.mockImplementation(async (ref: string) => {
      if (ref === 'users:currentUser') return { _id: 'user_123', name: 'Ana' };
      if (ref === 'onboarding:getOnboardingStatus') return { hasProfile: false, skippedOnboarding: false };
      return null;
    });
    const body = parse(await tool('get_my_profile').handler({ locale: 'en' }));
    expect(body.profile).toBeNull();
    expect(typeof body.onboarding.openingQuestion).toBe('string');
  });

  it('update_my_account sends only the given fields to users.updateProfile', async () => {
    fakeClient.mutation.mockResolvedValue({ success: true });
    await tool('update_my_account').handler({ name: 'Ana López' });
    expect(fakeClient.mutation).toHaveBeenCalledWith('users:updateProfile', { name: 'Ana López' });
  });

  it('update_my_account needs a field', async () => {
    expect((await tool('update_my_account').handler({})).isError).toBe(true);
  });

  it('update_my_profile_field patches one allowed field', async () => {
    await tool('update_my_profile_field').handler({ field: 'structuredProfile.keySkills', value: ['SQL', 'dbt'] });
    expect(fakeClient.mutation).toHaveBeenCalledWith('onboarding:updateProfileField', {
      field: 'structuredProfile.keySkills',
      value: ['SQL', 'dbt'],
    });
  });

  it('update_my_profile_field refuses a value of the wrong type for the field', async () => {
    const result = await tool('update_my_profile_field').handler({
      field: 'structuredProfile.yearsOfExperience',
      value: 'many',
    });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('start_onboarding_interview creates the same no-quota follow-up job as the web, after its rate limit', async () => {
    fakeClient.mutation.mockResolvedValue('job_f1');
    const result = await tool('start_onboarding_interview').handler({
      initialResponse: 'Llevo seis años como analista de datos en banca y quiero pasar a ingeniería.',
      locale: 'es',
    });

    expect(checkUserRouteBudget).toHaveBeenCalledWith('user_123', '/api/onboarding/follow-up');
    const args = mutationCall('aiJobs:create');
    expect(args).toMatchObject({ type: 'onboardingFollowUp', bridgeSecret: 'test-bridge-secret' });
    expect(JSON.parse(args.mcpContext)).toEqual({ version: 1, feature: 'onboardingFollowUp' });
    expect(parse(result)).toMatchObject({ jobId: 'job_f1', nextTool: 'get_job_search_ai_result' });
  });

  it('start_onboarding_interview stops when the hourly budget is spent', async () => {
    checkUserRouteBudget.mockResolvedValue(new Response(null, { status: 429 }));
    const result = await tool('start_onboarding_interview').handler({
      initialResponse: 'Llevo seis años como analista de datos en banca y quiero pasar a ingeniería.',
    });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('generate_onboarding_profile creates the profile job with the answers kept for saving', async () => {
    fakeClient.mutation.mockResolvedValue('job_p1');
    await tool('generate_onboarding_profile').handler({
      mode: 'interview',
      responses: answers,
      aspirations: { trackPreference: 'ic', targetRole: 'Data Engineer' },
      locale: 'es',
    });

    expect(checkUserRouteBudget).toHaveBeenCalledWith('user_123', '/api/onboarding/profile');
    const args = mutationCall('aiJobs:create');
    expect(args.type).toBe('onboardingProfile');
    expect(JSON.parse(args.mcpContext)).toEqual({
      version: 1,
      feature: 'onboardingProfile',
      mode: 'interview',
      responses: answers.map((a) => ({ ...a, responseMethod: 'text' })),
      aspirations: { trackPreference: 'ic', targetRole: 'Data Engineer' },
    });
  });
});

describe('get_job_search_ai_result', () => {
  const answers = [
    { question: 'q1', response: 'Trabajo con SQL y Python a diario.', responseMethod: 'text' },
    { question: 'q2', response: 'Quiero un rol remoto.', responseMethod: 'text' },
  ];
  const profileJob = (over: Record<string, unknown> = {}) => ({
    status: 'completed',
    type: 'onboardingProfile',
    modelUsed: 'm',
    result: { summary: 'Resumen', structuredProfile: { sector: 'Tech', keySkills: ['SQL', 'Kubernetes'] } },
    mcpContext: JSON.stringify({ version: 1, feature: 'onboardingProfile', mode: 'quick', responses: answers }),
    ...over,
  });

  it('reports a pending job', async () => {
    callInternalQuery.mockResolvedValue(profileJob({ status: 'processing', result: undefined }));
    const body = parse(await tool('get_job_search_ai_result').handler({ jobId: 'job_p1' }));
    expect(callInternalQuery).toHaveBeenCalledWith('aiJobs:getMcpJob', { jobId: 'job_p1', userId: 'user_123' });
    expect(body).toMatchObject({ status: 'processing', pollAfterSeconds: 5 });
  });

  it('saves the onboarding profile and finalizes the job in one internal mutation, keeping only the skills the user named', async () => {
    callInternalQuery.mockResolvedValue(profileJob());
    callInternalMutation.mockResolvedValue({ profileId: 'profile_1', saved: true });

    const body = parse(await tool('get_job_search_ai_result').handler({ jobId: 'job_p1' }));

    expect(callInternalMutation).toHaveBeenCalledWith('aiJobs:finalizeMcpOnboardingProfile', {
      jobId: 'job_p1',
      userId: 'user_123',
      summary: 'Resumen',
      structuredProfile: { sector: 'Tech', keySkills: ['SQL'], onboardingMode: 'quick' },
      rawResponses: answers,
    });
    // The save, the finalize and the draft cleanup are one transaction: no separate public writes.
    expect(fakeClient.mutation).not.toHaveBeenCalled();
    expect(body).toMatchObject({ status: 'completed', profileId: 'profile_1', summary: 'Resumen' });
  });

  it('a concurrent poll that lost the claim returns the saved profile without overwriting it', async () => {
    callInternalQuery.mockResolvedValue(profileJob());
    callInternalMutation.mockResolvedValue({ profileId: 'profile_1', saved: false });

    const body = parse(await tool('get_job_search_ai_result').handler({ jobId: 'job_p1' }));

    expect(body).toEqual({ jobId: 'job_p1', status: 'completed', profileId: 'profile_1', nextTool: 'get_my_profile' });
  });

  it('never saves the profile again after the first read', async () => {
    callInternalQuery.mockResolvedValue(profileJob({ mcpFinalizedAt: 5, mcpResultId: 'profile_1' }));
    const body = parse(await tool('get_job_search_ai_result').handler({ jobId: 'job_p1' }));
    expect(callInternalMutation).not.toHaveBeenCalled();
    expect(body).toMatchObject({ status: 'completed', profileId: 'profile_1' });
  });

  it('a late poll after the payload cleanup still returns the saved profile', async () => {
    callInternalQuery.mockResolvedValue(profileJob({ result: undefined, mcpFinalizedAt: 5, mcpResultId: 'profile_1' }));
    const result = await tool('get_job_search_ai_result').handler({ jobId: 'job_p1' });
    expect(result.isError).toBeFalsy();
    expect(callInternalMutation).not.toHaveBeenCalled();
    expect(parse(result)).toEqual({
      jobId: 'job_p1',
      status: 'completed',
      profileId: 'profile_1',
      nextTool: 'get_my_profile',
    });
  });

  it('returns the follow-up questions of an interview job', async () => {
    callInternalQuery.mockResolvedValue({
      status: 'completed',
      type: 'onboardingFollowUp',
      result: { questions: [{ question: '¿Qué te motiva?', placeholder: 'p' }, { question: ' ' }] },
      mcpContext: JSON.stringify({ version: 1, feature: 'onboardingFollowUp' }),
    });
    const body = parse(await tool('get_job_search_ai_result').handler({ jobId: 'job_f1' }));
    expect(body).toMatchObject({ status: 'completed', questions: [{ question: '¿Qué te motiva?', placeholder: 'p' }] });
  });

  it('refuses a job that belongs to another tool', async () => {
    callInternalQuery.mockResolvedValue({
      status: 'completed',
      type: 'cvRoast',
      mcpContext: JSON.stringify({ version: 1, feature: 'cvRoast' }),
    });
    expect((await tool('get_job_search_ai_result').handler({ jobId: 'job_x' })).isError).toBe(true);
  });

  it('reports a failed job', async () => {
    callInternalQuery.mockResolvedValue(profileJob({ status: 'failed', error: 'boom', result: undefined }));
    expect((await tool('get_job_search_ai_result').handler({ jobId: 'job_p1' })).isError).toBe(true);
  });
});

describe('extract_job_posting', () => {
  it('fetches the posting through the SSRF guard and creates the extractJob job', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('<html><body><h1>Data Engineer</h1><p>Acme busca...</p></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    fakeClient.mutation.mockResolvedValue('job_e1');

    const result = await tool('extract_job_posting').handler({ url: 'https://jobs.example.com/123' });

    expect(checkUserRouteBudget).toHaveBeenCalledWith('user_123', '/api/extract-job');
    expect(assertPublic).toHaveBeenCalledWith('jobs.example.com');
    const args = mutationCall('aiJobs:create');
    expect(args.type).toBe('extractJob');
    expect(args.userMessage).toContain('Data Engineer');
    expect(JSON.parse(args.mcpContext)).toEqual({
      version: 1,
      feature: 'extractJob',
      url: 'https://jobs.example.com/123',
    });
    expect(parse(result)).toMatchObject({ jobId: 'job_e1', nextTool: 'get_job_search_ai_result' });
  });

  it('refuses a private address without fetching it', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await tool('extract_job_posting').handler({ url: 'http://169.254.169.254/latest' });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('needs a url or a text', async () => {
    expect((await tool('extract_job_posting').handler({})).isError).toBe(true);
  });

  it('the result suggests the tracker entry the web form would prefill', async () => {
    callInternalQuery.mockResolvedValue({
      status: 'completed',
      type: 'extractJob',
      result: {
        company: 'Acme',
        role: 'Data Engineer',
        location: 'Madrid',
        summary: 'Plataforma de datos',
        salaryMin: 40000,
        salaryMax: 50000,
        salaryPeriod: 'annual',
        workMode: 'on-site',
      },
      mcpContext: JSON.stringify({ version: 1, feature: 'extractJob', url: 'https://jobs.example.com/123' }),
    });
    const body = parse(await tool('get_job_search_ai_result').handler({ jobId: 'job_e1' }));
    expect(body.suggestedApplication).toEqual({
      company: 'Acme',
      role: 'Data Engineer',
      location: 'Madrid',
      jobDescription: expect.stringContaining('Plataforma de datos'),
      salaryMin: 40000,
      salaryMax: 50000,
      workMode: 'onsite',
      url: 'https://jobs.example.com/123',
    });
  });
});
