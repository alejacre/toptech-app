import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { OnboardingAnalytics } from '@/app/[locale]/(app)/onboarding/_components/use-onboarding-analytics';

// Convex is faked at the hook boundary: getDraft and aiJobs.getStatus read from
// this controllable store, mutations are spies. The real useAiJob runs on top.
const convex = vi.hoisted(() => {
  const spy = () => vi.fn<(...args: unknown[]) => Promise<unknown>>();
  const mutations = {
    'onboarding:saveDraft': spy(),
    'onboarding:clearDraft': spy(),
    'onboarding:upsertProfile': spy(),
  };
  // A spy marks the promise it returns as handled, which would hide a rejection
  // the hook forgot to catch; hand the hook a fresh promise, as Convex does.
  const clients: Record<string, (...args: unknown[]) => Promise<unknown>> = Object.fromEntries(
    Object.entries(mutations).map(([name, mutation]) => [
      name,
      (...args: unknown[]) => mutation(...args).then((value) => value),
    ]),
  );
  return { draft: undefined as unknown, jobs: {} as Record<string, unknown>, mutations, clients };
});

vi.mock('convex/react', () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args?: unknown) => {
    const name = getFunctionName(ref);
    if (name === 'onboarding:getDraft') return convex.draft;
    if (name === 'aiJobs:getStatus') {
      return args === 'skip' ? undefined : convex.jobs[(args as { jobId: string }).jobId];
    }
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => convex.clients[getFunctionName(ref)],
}));

const reportError = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => reportError }));

// Namespaced keys so a test can tell `onboarding.error.*` from `errors.*` copy.
vi.mock('next-intl', () => {
  const translators = new Map<string, (key: string) => string>();
  return {
    useTranslations: (namespace = '') => {
      if (!translators.has(namespace))
        translators.set(namespace, (key: string) => (namespace ? `${namespace}.${key}` : key));
      return translators.get(namespace)!;
    },
    useLocale: () => 'en',
  };
});

import { useOnboardingWizard } from '@/app/[locale]/(app)/onboarding/_components/use-onboarding-wizard';
import { getOnboardingOpeningQuestion } from '@/lib/ai/prompts/onboarding-prompts';

const saveDraft = convex.mutations['onboarding:saveDraft'];
const clearDraft = convex.mutations['onboarding:clearDraft'];
const upsertProfile = convex.mutations['onboarding:upsertProfile'];

const FOLLOW_UP_URL = '/api/onboarding/follow-up';
const PROFILE_URL = '/api/onboarding/profile';

type ApiReply = { status?: number; body: Record<string, unknown> };
let apiReplies: Record<string, ApiReply>;
const fetchMock = vi.fn(async (url: string) => {
  const reply = apiReplies[url];
  if (!reply) throw new Error(`Unexpected fetch ${url}`);
  return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
});

function postedBody(url: string): unknown {
  const call = fetchMock.mock.calls.find(([calledUrl]) => calledUrl === url) as unknown as
    [string, RequestInit] | undefined;
  return call ? JSON.parse(String(call[1].body)) : undefined;
}

function makeAnalytics(): OnboardingAnalytics {
  return {
    started: vi.fn(),
    modeSelected: vi.fn(),
    stepStarted: vi.fn(),
    stepCompleted: vi.fn(),
    skipped: vi.fn(),
    error: vi.fn(),
    completed: vi.fn(),
  };
}

function renderWizard() {
  const analytics = makeAnalytics();
  return renderHook(() => useOnboardingWizard({ analytics, telemetrySource: 'new' }));
}

type Wizard = ReturnType<typeof renderWizard>['result'];

const QUICK_ANSWERS = {
  sector: 'Tech',
  experience: '2-5 años',
  level: 'Senior',
  role: 'Data Analyst',
  goal: 'Ascender',
};
const ASPIRATIONS = { trackPreference: 'ic', targetRole: 'Data Engineer', targetSeniority: 'senior' };
const OPENING_ANSWER = 'Opening answer placeholder, long enough for the API minimum';
const FOLLOW_UPS = [
  { question: 'Follow-up question one placeholder?', placeholder: '' },
  { question: 'Follow-up question two placeholder?', placeholder: '' },
];
const PROFILE_RESULT = {
  summary: 'Summary placeholder',
  structuredProfile: {
    sector: 'Tech',
    // "Data Analysis" shares a word with the stated role; "SQL" is a guess.
    keySkills: ['Data Analysis', 'SQL'],
    aspirations: { trackPreference: 'manager', invented: 'placeholder' },
  },
};

function answerQuickQuestions(result: Wizard) {
  act(() => result.current.dispatch({ type: 'SELECT_MODE', mode: 'quick' }));
  for (const [id, value] of Object.entries(QUICK_ANSWERS)) {
    act(() => result.current.handleQuickAnswer(id, value));
  }
}

async function answerAspirations(result: Wizard) {
  for (const [id, value] of Object.entries(ASPIRATIONS)) {
    await act(async () => result.current.handleAspirationAnswer(id, value));
  }
}

async function submitOpening(result: Wizard) {
  act(() => result.current.dispatch({ type: 'SELECT_MODE', mode: 'interview' }));
  await act(async () => result.current.handleOpeningSubmit(OPENING_ANSWER, 'text'));
}

/** Quick mode through the aspirations, which requests the profile. */
async function reachProfile(result: Wizard) {
  answerQuickQuestions(result);
  await answerAspirations(result);
}

/** The wizard step that calls each onboarding API route. */
const REACH_ROUTE: Record<string, (result: Wizard) => Promise<void>> = {
  [FOLLOW_UP_URL]: submitOpening,
  [PROFILE_URL]: reachProfile,
};

beforeEach(() => {
  convex.draft = null;
  convex.jobs = {};
  for (const mutation of Object.values(convex.mutations)) mutation.mockReset().mockResolvedValue(null);
  apiReplies = {
    [FOLLOW_UP_URL]: { body: { success: true, jobId: 'job_follow_up' } },
    [PROFILE_URL]: { body: { success: true, jobId: 'job_profile' } },
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useOnboardingWizard: draft', () => {
  it('saves nothing until the draft query resolves', () => {
    convex.draft = undefined;
    const { result, rerender } = renderWizard();

    expect(result.current.isRestoringDraft).toBe(true);
    act(() => result.current.dispatch({ type: 'SELECT_MODE', mode: 'quick' }));
    expect(saveDraft).not.toHaveBeenCalled();

    convex.draft = null;
    rerender();
    expect(result.current.isRestoringDraft).toBe(false);
  });

  it('resumes a quick draft once; later draft values never re-apply it, even after a reset', () => {
    const quickDraft = {
      mode: 'quick',
      step: 'aspirations',
      quickModeAnswers: QUICK_ANSWERS,
      aspirationAnswers: { trackPreference: 'ic' },
      currentQuickIndex: 4,
      currentAspirationIndex: 1,
      updatedAt: 1,
    };
    convex.draft = quickDraft;
    const { result, rerender } = renderWizard();

    expect(result.current.resumedFromDraft).toBe(true);
    expect(result.current.state).toMatchObject({
      mode: 'quick',
      step: 'aspirations',
      quickModeAnswers: QUICK_ANSWERS,
      aspirationAnswers: { trackPreference: 'ic' },
      currentAspirationIndex: 1,
    });

    act(() => result.current.reset());
    expect(clearDraft).toHaveBeenCalledTimes(1);

    // The row we wrote echoes back before the delete lands.
    convex.draft = { ...quickDraft, updatedAt: 2 };
    rerender();
    expect(result.current.state.step).toBe('modeSelection');
  });

  it('saves each enumerated step with the exact six-field payload', () => {
    const { result } = renderWizard();

    act(() => result.current.dispatch({ type: 'SELECT_MODE', mode: 'quick' }));
    act(() => result.current.handleQuickAnswer('sector', 'Tech'));

    expect(saveDraft).toHaveBeenCalledTimes(2);
    expect(saveDraft).toHaveBeenLastCalledWith({
      mode: 'quick',
      step: 'quickMode',
      quickModeAnswers: { sector: 'Tech' },
      aspirationAnswers: {},
      currentQuickIndex: 1,
      currentAspirationIndex: 0,
    });

    // A new state with the same draft slice must not write again.
    act(() => result.current.dispatch({ type: 'SELECT_MODE', mode: 'quick' }));
    expect(result.current.state.currentQuickIndex).toBe(1);
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  it('keeps the wizard moving and reports it when saving the draft fails', async () => {
    const failure = new Error('offline');
    saveDraft.mockRejectedValue(failure);
    reportError.mockClear();
    const { result } = renderWizard();

    act(() => result.current.dispatch({ type: 'SELECT_MODE', mode: 'quick' }));
    await act(async () => {});

    expect(saveDraft).toHaveBeenCalled();
    expect(result.current.state.step).toBe('quickMode');
    expect(reportError).toHaveBeenCalledWith({
      feature: 'onboarding',
      errorType: 'api_error',
      error: failure,
      phase: 'draft_save',
    });
  });

  it('resumes an interview draft at the first job and clears it when that step is skipped', () => {
    convex.draft = {
      mode: 'interview',
      step: 'addFirstJob',
      quickModeAnswers: {},
      aspirationAnswers: ASPIRATIONS,
      currentQuickIndex: 0,
      currentAspirationIndex: 2,
      updatedAt: 1,
    };
    const { result } = renderWizard();
    expect(result.current.state.step).toBe('addFirstJob');
    expect(result.current.resumedFromDraft).toBe(true);

    act(() => result.current.dispatch({ type: 'SKIP_JOB' }));

    expect(result.current.state.step).toBe('complete');
    expect(clearDraft).toHaveBeenCalledTimes(1);
  });

  it('drops an interview draft saved before the profile step, which has no answers to finish it', () => {
    convex.draft = {
      mode: 'interview',
      step: 'aspirations',
      quickModeAnswers: {},
      aspirationAnswers: { trackPreference: 'ic' },
      currentQuickIndex: 0,
      currentAspirationIndex: 1,
      updatedAt: 1,
    };
    const { result } = renderWizard();

    expect(result.current.state.step).toBe('modeSelection');
    expect(result.current.resumedFromDraft).toBe(false);
    expect(clearDraft).toHaveBeenCalledTimes(1);
  });
});

describe('useOnboardingWizard: quick flow', () => {
  it('generates the profile once from the quick answers and saves only the stated skills', async () => {
    convex.jobs.job_profile = { status: 'completed', result: PROFILE_RESULT };
    const { result } = renderWizard();

    answerQuickQuestions(result);
    await answerAspirations(result);

    await waitFor(() => expect(result.current.state.step).toBe('addFirstJob'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const rawResponses = [
      { question: 'sector', response: 'Tech', responseMethod: 'text' },
      { question: 'experience', response: '2-5 años', responseMethod: 'text' },
      { question: 'level', response: 'Senior', responseMethod: 'text' },
      { question: 'role', response: 'Data Analyst', responseMethod: 'text' },
      { question: 'goal', response: 'Ascender', responseMethod: 'text' },
    ];
    expect(postedBody(PROFILE_URL)).toEqual({ responses: rawResponses, mode: 'quick', locale: 'en' });
    expect(upsertProfile).toHaveBeenCalledExactlyOnceWith({
      summary: 'Summary placeholder',
      structuredProfile: {
        sector: 'Tech',
        keySkills: ['Data Analysis'],
        onboardingMode: 'quick',
        aspirations: { trackPreference: 'ic', targetRole: 'Data Engineer', targetSeniority: 'senior' },
      },
      rawResponses,
    });
  });

  it('shows the generic error when saving the generated profile fails', async () => {
    convex.jobs.job_profile = { status: 'completed', result: PROFILE_RESULT };
    upsertProfile.mockRejectedValue(new Error('validator'));
    const { result } = renderWizard();

    answerQuickQuestions(result);
    await answerAspirations(result);

    await waitFor(() => expect(result.current.state.step).toBe('error'));
    expect(result.current.state.error).toBe('onboarding.error.generic');
  });
});

describe('useOnboardingWizard: interview flow', () => {
  it('asks in the user locale, saves every answer in the profile, and drafts nothing before the first job', async () => {
    convex.jobs.job_follow_up = { status: 'completed', result: { questions: FOLLOW_UPS } };
    convex.jobs.job_profile = { status: 'completed', result: PROFILE_RESULT };
    const { result } = renderWizard();

    await submitOpening(result);
    expect(postedBody(FOLLOW_UP_URL)).toEqual({ initialResponse: OPENING_ANSWER, locale: 'en' });
    await waitFor(() => expect(result.current.state.step).toBe('followUp'));

    act(() => result.current.handleFollowUpSubmit('Follow-up answer one placeholder', 'voice'));
    act(() => result.current.handleFollowUpSubmit('Follow-up answer two placeholder', 'text'));
    expect(result.current.state.step).toBe('aspirations');
    await answerAspirations(result);

    await waitFor(() => expect(result.current.state.step).toBe('addFirstJob'));
    const rawResponses = [
      { question: getOnboardingOpeningQuestion('en'), response: OPENING_ANSWER, responseMethod: 'text' },
      { question: FOLLOW_UPS[0].question, response: 'Follow-up answer one placeholder', responseMethod: 'voice' },
      { question: FOLLOW_UPS[1].question, response: 'Follow-up answer two placeholder', responseMethod: 'text' },
    ];
    expect(postedBody(PROFILE_URL)).toEqual({ responses: rawResponses, mode: 'interview', locale: 'en' });
    expect(upsertProfile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        rawResponses,
        structuredProfile: expect.objectContaining({ onboardingMode: 'interview' }),
      }),
    );
    expect(saveDraft).toHaveBeenCalledExactlyOnceWith({
      mode: 'interview',
      step: 'addFirstJob',
      quickModeAnswers: {},
      aspirationAnswers: ASPIRATIONS,
      currentQuickIndex: 0,
      currentAspirationIndex: 2,
    });
  });

  it('ignores a follow-up job that settles after the user starts over', async () => {
    convex.jobs.job_follow_up = { status: 'pending' };
    const { result, rerender } = renderWizard();

    await submitOpening(result);
    expect(result.current.state.step).toBe('generatingFollowUps');
    act(() => result.current.reset());

    convex.jobs.job_follow_up = { status: 'completed', result: { questions: FOLLOW_UPS } };
    rerender();

    expect(result.current.state.step).toBe('modeSelection');
  });
});

describe('useOnboardingWizard: error copy', () => {
  it.each([
    { job: 'job_follow_up', reach: submitOpening, code: 'AI_DISABLED', expected: 'errors.jobError.aiDisabled' },
    {
      job: 'job_profile',
      reach: reachProfile,
      code: 'MALFORMED_TOOL_OUTPUT',
      expected: 'errors.jobError.malformedOutput',
    },
    { job: 'job_profile', reach: reachProfile, code: 'PROVIDER_FAILURE', expected: 'onboarding.error.profile' },
  ])('a $job failing with $code shows $expected', async ({ job, reach, code, expected }) => {
    convex.jobs[job] = { status: 'failed', error: code };
    const { result } = renderWizard();

    await reach(result);

    await waitFor(() => expect(result.current.state.step).toBe('error'));
    expect(result.current.state.error).toBe(expected);
  });

  it.each([
    {
      route: FOLLOW_UP_URL,
      reply: { status: 500, body: { success: false, error: 'Error generando preguntas' } },
      expected: 'onboarding.error.followUps',
    },
    {
      route: PROFILE_URL,
      reply: { status: 500, body: { success: false, error: 'Error generando perfil' } },
      expected: 'onboarding.error.profile',
    },
    {
      route: FOLLOW_UP_URL,
      reply: { status: 429, body: { success: false, error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.' } },
      expected: 'errors.api.rateLimit',
    },
    {
      route: FOLLOW_UP_URL,
      reply: { status: 429, body: { success: false, code: 'AI_FAILED_JOB_CAP', error: 'Mensaje del servidor' } },
      expected: 'errors.jobError.failedJobCap',
    },
  ])('a $reply.status reply from $route shows $expected, not the server text', async ({ route, reply, expected }) => {
    apiReplies[route] = reply;
    const { result } = renderWizard();

    await REACH_ROUTE[route](result);

    await waitFor(() => expect(result.current.state.step).toBe('error'));
    expect(result.current.state.error).toBe(expected);
  });
});
