import { act, renderHook } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type FunctionRef = Parameters<typeof getFunctionName>[0];

const mocks = vi.hoisted(() => ({ jobs: {} as Record<string, unknown> }));

// The real useAiJob runs on top of this, so a job settles the way production
// sees it: through `aiJobs:getStatus` for the job the hook is watching.
vi.mock('convex/react', () => ({
  useQuery: (ref: FunctionRef, args: 'skip' | { jobId: string }) => {
    const name = getFunctionName(ref);
    if (name !== 'aiJobs:getStatus') throw new Error(`Unexpected query ${name}`);
    return args === 'skip' ? undefined : (mocks.jobs[args.jobId] ?? null);
  },
}));

import { useResumeAssist, type AssistRequest } from '@/app/[locale]/(app)/resume-builder/_hooks/use-resume-assist';
import { AI_JOB_ERRORS } from '@/lib/constants/ai-job-errors';
import type { Id } from '../../../../convex/_generated/dataModel';

const DOC_ID = 'doc_1' as Id<'resumeDocuments'>;
const REQUEST: AssistRequest = {
  target: 'summary',
  currentText: 'CV placeholder',
  instruction: 'Más concreto',
  jobApplicationId: 'job_app_1',
};
const PROPOSAL = { text: 'CV placeholder, more specific', rationale: 'Names the result' };
const RUNNING = { status: 'processing', createdAt: 1_000 };

const fetchMock = vi.fn<typeof fetch>();

/** `/api/resume/assist` answers with `json` (after `gate`, when given); error reports are accepted. */
function serveAssist(json: unknown, init: { ok?: boolean; status?: number; gate?: Promise<void> } = {}) {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/error-log') return { ok: true, status: 200, json: async () => ({}) } as Response;
    if (url !== '/api/resume/assist') throw new Error(`Unexpected fetch ${url}`);
    await init.gate;
    return { ok: init.ok ?? true, status: init.status ?? 200, json: async () => json } as Response;
  });
}

function bodiesSentTo(url: string) {
  return fetchMock.mock.calls
    .filter(([input]) => String(input) === url)
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
}

/** Render the hook and start an assist that the API accepted as `job_1`, now running. */
async function startRunning() {
  mocks.jobs.job_1 = RUNNING;
  const hook = renderHook(() => useResumeAssist(DOC_ID));
  await act(() => hook.result.current.start(REQUEST));
  return hook;
}

describe('useResumeAssist', () => {
  beforeEach(() => {
    mocks.jobs = {};
    fetchMock.mockReset();
    serveAssist({ success: true, jobId: 'job_1' });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('goes from idle to requesting to running and asks for an improve assist on the document', async () => {
    let release!: () => void;
    serveAssist({ success: true, jobId: 'job_1' }, { gate: new Promise((resolve) => (release = resolve)) });
    mocks.jobs.job_1 = RUNNING;
    const { result } = renderHook(() => useResumeAssist(DOC_ID));
    expect(result.current.phase).toBe('idle');

    let started!: Promise<void>;
    act(() => {
      started = result.current.start(REQUEST);
    });
    expect(result.current.phase).toBe('requesting');
    expect(result.current.request).toEqual(REQUEST);

    await act(async () => {
      release();
      await started;
    });
    expect(result.current).toMatchObject({ phase: 'running', jobStatus: 'processing', jobStartedAt: 1_000 });
    expect(bodiesSentTo('/api/resume/assist')).toEqual([
      {
        documentId: 'doc_1',
        target: 'summary',
        kind: 'improve',
        instruction: 'Más concreto',
        jobApplicationId: 'job_app_1',
        locale: 'es',
      },
    ]);
  });

  it.each([
    { shown: 'its proposals', stored: { proposals: [PROPOSAL] }, proposals: [PROPOSAL] },
    { shown: 'no proposals when they are not a list', stored: { proposals: 'not a list' }, proposals: [] },
  ])('is ready with $shown when the job completes', async ({ stored, proposals }) => {
    const { result, rerender } = await startRunning();

    mocks.jobs.job_1 = { status: 'completed', result: stored };
    rerender();

    expect(result.current.phase).toBe('ready');
    expect(result.current.proposals).toEqual(proposals);
    expect(result.current.error).toBeNull();
  });

  // Malformed output means every proposal failed the grounding gate, which the
  // assist copy explains; other job errors use the shared errors copy.
  it.each([
    { jobError: AI_JOB_ERRORS.malformedToolOutput, message: 'failed' },
    { jobError: AI_JOB_ERRORS.aiDisabled, message: 'jobError.aiDisabled' },
  ])('shows $message when the job fails with $jobError', async ({ jobError, message }) => {
    const { result, rerender } = await startRunning();

    mocks.jobs.job_1 = { status: 'failed', error: jobError };
    rerender();

    expect(result.current.phase).toBe('error');
    expect(result.current.error).toBe(message);
    expect(result.current.proposals).toEqual([]);
  });

  it.each([
    { refusal: 'a non-OK response', json: { success: true, jobId: 'job_1' }, ok: false, status: 400 },
    { refusal: 'success: false', json: { success: false, error: 'Synthetic refusal' }, ok: true, status: 200 },
  ])('shows the generic error and reports it when the API answers with $refusal', async ({ json, ok, status }) => {
    serveAssist(json, { ok, status });
    mocks.jobs.job_1 = RUNNING;
    const { result } = renderHook(() => useResumeAssist(DOC_ID));

    await act(() => result.current.start(REQUEST));

    expect(result.current.phase).toBe('error');
    expect(result.current.error).toBe('jobError.generic');
    expect(result.current.jobStatus).toBeNull();
    expect(bodiesSentTo('/api/error-log')).toEqual([
      expect.objectContaining({ feature: 'resumeBuilder', errorType: 'api_error', phase: 'resume_assist' }),
    ]);
  });

  it('says the plan has no uses left, without reporting a failure, when the API refuses with plan_limit', async () => {
    serveAssist(
      { success: false, code: 'plan_limit', error: 'Esta herramienta no está disponible en tu plan actual.' },
      { ok: false, status: 403 },
    );
    const { result } = renderHook(() => useResumeAssist(DOC_ID));

    await act(() => result.current.start(REQUEST));

    expect(result.current.phase).toBe('error');
    expect(result.current.error).toBe('planLimit.message');
    expect(bodiesSentTo('/api/error-log')).toEqual([]);
  });

  it('ignores a second start while the first assist is requesting or running', async () => {
    let release!: () => void;
    serveAssist({ success: true, jobId: 'job_1' }, { gate: new Promise((resolve) => (release = resolve)) });
    mocks.jobs.job_1 = RUNNING;
    const { result } = renderHook(() => useResumeAssist(DOC_ID));
    const other: AssistRequest = { target: 'experience.0', currentText: 'CV placeholder', kind: 'tailor' };

    let started!: Promise<void>;
    act(() => {
      started = result.current.start(REQUEST);
    });
    act(() => {
      void result.current.start(other);
    });
    expect(result.current.phase).toBe('requesting');
    expect(result.current.request).toEqual(REQUEST);
    expect(bodiesSentTo('/api/resume/assist')).toHaveLength(1);

    await act(async () => {
      release();
      await started;
    });
    await act(() => result.current.start(other));

    expect(result.current.phase).toBe('running');
    expect(result.current.request).toEqual(REQUEST);
    expect(bodiesSentTo('/api/resume/assist')).toHaveLength(1);
  });

  it.each([
    { settled: 'completed', job: { status: 'completed', result: { proposals: [PROPOSAL] } } },
    { settled: 'failed', job: { status: 'failed', error: AI_JOB_ERRORS.malformedToolOutput } },
  ])('close() after a $settled job clears the request, proposals and error', async ({ job }) => {
    const { result, rerender } = await startRunning();
    mocks.jobs.job_1 = job;
    rerender();
    expect(result.current.phase).not.toBe('running');

    act(() => result.current.close());

    expect(result.current).toMatchObject({ phase: 'idle', request: null, proposals: [], error: null, jobStatus: null });
  });

  it('close() detaches the running job, so its later completion shows no proposals', async () => {
    const { result, rerender } = await startRunning();

    act(() => result.current.close());
    mocks.jobs.job_1 = { status: 'completed', result: { proposals: [PROPOSAL] } };
    rerender();

    expect(result.current).toMatchObject({ phase: 'idle', proposals: [], jobStatus: null });
  });
});
