import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A fake Convex: the job each id points at, the account's running job, and the saved roasts.
const convex = vi.hoisted(() => ({
  jobs: new Map<string, Record<string, unknown>>(),
  active: null as null | { jobId: string },
  roasts: new Map<string, Record<string, unknown> | null>(),
  auth: { isLoading: false, isAuthenticated: true },
}));
const reportError = vi.hoisted(() => vi.fn());

vi.mock('convex/react', () => ({
  useConvexAuth: () => convex.auth,
  useQuery: (ref: string, args: 'skip' | { jobId?: string; id?: string }) => {
    if (args === 'skip') return undefined;
    if (ref === 'aiJobs:getLatestActive') return convex.active;
    if (ref === 'aiJobs:getStatus') return convex.jobs.get(args.jobId!) ?? null;
    if (ref === 'cvRoasts:getById') return convex.roasts.get(args.id!);
    return undefined;
  },
}));
vi.mock('../../../../convex/_generated/api', () => ({
  api: { aiJobs: { getStatus: 'aiJobs:getStatus', getLatestActive: 'aiJobs:getLatestActive' } },
}));
vi.mock('@/lib/posthog', () => ({ capture: vi.fn(), isCapturing: () => false }));
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => reportError }));

import type { FunctionReference } from 'convex/server';
import { UserFacingError, useToolRun } from '@/lib/tool-run/use-tool-run';
import { AI_JOB_ERRORS } from '@/lib/constants/ai-job-errors';

const fetchMock = vi.fn();
const getRoast = 'cvRoasts:getById' as unknown as FunctionReference<'query', 'public', { id: string }>;

function answer(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function renderRun(onComplete = vi.fn(), errorKeys?: Record<string, string>) {
  return renderHook(() =>
    useToolRun({
      tool: 'cvRoast',
      endpoint: '/api/roast-cv',
      resultQuery: getRoast,
      fallbackErrorKey: 'errors.api.cvAnalysis',
      errorKeys,
      onComplete,
    }),
  );
}

/** Start a run whose job `jobId` is processing. */
async function startJob(result: { current: ReturnType<typeof useToolRun> }, jobId: string) {
  fetchMock.mockResolvedValue(answer(200, { success: true, jobId }));
  convex.jobs.set(jobId, { status: 'processing', createdAt: 5 });
  await act(() => result.current.start(() => ({ cvContent: 'cv' })));
}

beforeEach(() => {
  convex.jobs.clear();
  convex.roasts.clear();
  convex.active = null;
  convex.auth = { isLoading: false, isAuthenticated: true };
  sessionStorage.clear();
  reportError.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('useToolRun', () => {
  it('creates the job, shows its progress, then settles on the saved row', async () => {
    const onComplete = vi.fn();
    const { result, rerender } = renderRun(onComplete);
    expect(result.current.view).toBe('form');

    await startJob(result, 'job_1');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ cvContent: 'cv' });
    expect(result.current.view).toBe('loading');
    expect(result.current.jobStartedAt).toBe(5);

    convex.roasts.set('roast_1', { _id: 'roast_1', analysis: { overallScore: 70 } });
    convex.jobs.set('job_1', { status: 'completed', result: { overallScore: 70 }, resultId: 'roast_1' });
    rerender();
    await waitFor(() => expect(result.current.view).toBe('result'));
    expect(result.current.row).toEqual({ _id: 'roast_1', analysis: { overallScore: 70 } });
    expect(onComplete).toHaveBeenCalledWith({ resultId: 'roast_1', data: { overallScore: 70 } });
  });

  it('keeps the progress, status and timer on screen until the saved row is in', async () => {
    const { result, rerender } = renderRun();
    await startJob(result, 'job_1');

    convex.jobs.set('job_1', { status: 'completed', result: {}, resultId: 'roast_1' });
    rerender();
    await waitFor(() => expect(result.current.resultId).toBe('roast_1'));
    expect(result.current.view).toBe('loading');
    expect(result.current.jobStatus).toBe('processing');
    expect(result.current.jobStartedAt).toBe(5);
    expect(result.current.row).toBeNull();

    convex.roasts.set('roast_1', { _id: 'roast_1' });
    rerender();
    expect(result.current.view).toBe('result');
  });

  it('shows the saved result again after a reload, without replaying the job', async () => {
    const onComplete = vi.fn();
    const first = renderRun(onComplete);
    await startJob(first.result, 'job_1');
    convex.roasts.set('roast_1', { _id: 'roast_1' });
    convex.jobs.set('job_1', { status: 'completed', result: {}, resultId: 'roast_1' });
    first.rerender();
    await waitFor(() => expect(first.result.current.view).toBe('result'));
    first.unmount();

    const reloaded = renderRun(onComplete);
    expect(reloaded.result.current.view).toBe('result');
    expect(reloaded.result.current.row).toEqual({ _id: 'roast_1' });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('forgets a stored result whose row is gone', () => {
    sessionStorage.setItem('cvRoast.resultId', 'roast_deleted');
    convex.roasts.set('roast_deleted', null);
    const { result } = renderRun();
    expect(result.current.view).toBe('form');
    expect(sessionStorage.getItem('cvRoast.resultId')).toBeNull();
  });

  it('keeps a stored result while the session loads after a hard reload', () => {
    sessionStorage.setItem('cvRoast.resultId', 'roast_1');
    convex.roasts.set('roast_1', null);
    convex.auth = { isLoading: true, isAuthenticated: false };
    const { result, rerender } = renderRun();
    expect(result.current.view).toBe('loading');
    expect(sessionStorage.getItem('cvRoast.resultId')).toBe('roast_1');

    convex.roasts.set('roast_1', { _id: 'roast_1', analysis: {} });
    convex.auth = { isLoading: false, isAuthenticated: true };
    rerender();
    expect(result.current.view).toBe('result');
    expect(sessionStorage.getItem('cvRoast.resultId')).toBe('roast_1');
  });

  it('posts once when start is called twice before the next render', async () => {
    fetchMock.mockResolvedValue(answer(200, { success: true, jobId: 'job_1' }));
    convex.jobs.set('job_1', { status: 'processing', createdAt: 5 });
    const { result } = renderRun();
    await act(async () => {
      const body = () => ({ cvContent: 'cv' });
      await Promise.all([result.current.start(body), result.current.start(body)]);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reset and a new run clear the stored result', async () => {
    sessionStorage.setItem('cvRoast.resultId', 'roast_1');
    convex.roasts.set('roast_1', { _id: 'roast_1' });
    const { result } = renderRun();
    expect(result.current.view).toBe('result');

    act(() => result.current.reset());
    expect(result.current.view).toBe('form');
    expect(result.current.resultId).toBeNull();
    expect(sessionStorage.getItem('cvRoast.resultId')).toBeNull();

    sessionStorage.setItem('cvRoast.resultId', 'roast_1');
    await startJob(result, 'job_2');
    expect(sessionStorage.getItem('cvRoast.resultId')).toBeNull();
    expect(result.current.view).toBe('loading');
  });

  it('turns a plan-limit refusal into the plan notice, not an error', async () => {
    fetchMock.mockResolvedValue(answer(403, { success: false, code: 'plan_limit', error: 'Esta herramienta…' }));
    const { result } = renderRun();
    await act(() => result.current.start(() => ({})));
    expect(result.current.planLimited).toBe(true);
    expect(result.current.error).toBeNull();
    expect(result.current.view).toBe('form');
    expect(reportError).not.toHaveBeenCalled();
  });

  it('never shows the server text: a failed create gets the tool copy', async () => {
    fetchMock.mockResolvedValue(answer(500, { success: false, error: 'TypeError: x is undefined' }));
    const { result } = renderRun();
    await act(() => result.current.start(() => ({})));
    expect(result.current.error).toBe('errors.api.cvAnalysis');
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ feature: 'cvRoast', phase: 'api_call' }));
  });

  it('treats a success without a job as a failure', async () => {
    fetchMock.mockResolvedValue(answer(200, { success: true, resultId: 'roast_1' }));
    const { result } = renderRun();
    await act(() => result.current.start(() => ({})));
    expect(result.current.view).toBe('form');
    expect(result.current.error).toBe('errors.api.cvAnalysis');
  });

  it('words a rate limit and a refusal code with their own copy', async () => {
    fetchMock.mockResolvedValueOnce(answer(429, { success: false, error: 'Demasiadas solicitudes.' }));
    const { result } = renderRun();
    await act(() => result.current.start(() => ({})));
    expect(result.current.error).toBe('errors.api.rateLimit');

    fetchMock.mockResolvedValueOnce(answer(429, { success: false, code: 'AI_FAILED_JOB_CAP' }));
    await act(() => result.current.start(() => ({})));
    expect(result.current.error).toBe('errors.jobError.failedJobCap');
  });

  it("words a failed job by its code, with the page's own key when it has one", async () => {
    const { result, rerender } = renderRun(vi.fn(), {
      [AI_JOB_ERRORS.cvTooLong]: 'tools.cvRoast.errors.cvTooLong',
    });
    await startJob(result, 'job_2');

    convex.jobs.set('job_2', { status: 'failed', error: AI_JOB_ERRORS.cvTooLong });
    rerender();
    await waitFor(() => expect(result.current.error).toBe('tools.cvRoast.errors.cvTooLong'));
    expect(result.current.view).toBe('form');
  });

  it('gives a provider failure the tool copy', async () => {
    const { result, rerender } = renderRun();
    await startJob(result, 'job_2');
    convex.jobs.set('job_2', { status: 'failed', error: AI_JOB_ERRORS.providerFailure });
    rerender();
    await waitFor(() => expect(result.current.error).toBe('errors.api.cvAnalysis'));
  });

  it('shows a page-worded failure as is and does not report it', async () => {
    const { result } = renderRun();
    await act(() =>
      result.current.start(() => {
        throw new UserFacingError('Este PDF parece escaneado');
      }),
    );
    expect(result.current.error).toBe('Este PDF parece escaneado');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it('never retries the create call, even when the network drops', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = renderRun();
    await act(() => result.current.start(() => ({})));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe('errors.api.cvAnalysis');
  });

  it('resumes the job it started after a refresh', () => {
    sessionStorage.setItem('cvRoast.jobId', 'job_3');
    convex.jobs.set('job_3', { status: 'processing' });
    const { result } = renderRun();
    expect(result.current.view).toBe('loading');
  });

  it('retry dismisses the error and keeps the form', async () => {
    fetchMock.mockResolvedValue(answer(500, {}));
    const { result } = renderRun();
    await act(() => result.current.start(() => ({})));
    act(() => result.current.retry());
    expect(result.current.error).toBeNull();
    expect(result.current.view).toBe('form');
  });
});
