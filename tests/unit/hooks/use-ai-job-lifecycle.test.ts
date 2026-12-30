import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const { mockUseQuery, mockCapture, mockIsCapturing } = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
  mockCapture: vi.fn(),
  mockIsCapturing: vi.fn(() => true),
}));

vi.mock('convex/react', () => ({
  useQuery: mockUseQuery,
}));

vi.mock('@/lib/posthog', () => ({
  capture: mockCapture,
  isCapturing: mockIsCapturing,
}));

// Use sentinel strings for api references so we can match on them reliably.
vi.mock('../../../convex/_generated/api', () => ({
  api: {
    aiJobs: {
      getStatus: 'aiJobs:getStatus',
      getLatestActive: 'aiJobs:getLatestActive',
    },
  },
}));

import { useAiJobLifecycle } from '@/hooks/use-ai-job-lifecycle';
import type { Id } from '../../../convex/_generated/dataModel';

const STORAGE_KEY = 'cvRoast.jobId';
const JOB_A = 'job_A' as Id<'aiJobs'>;
const JOB_B = 'job_B' as Id<'aiJobs'>;

/**
 * Route mock useQuery responses by the query reference being called, not by
 * call order. This is robust against re-render shuffling and extra queries.
 *
 * useAiJobLifecycle calls:
 *   - useQuery(api.aiJobs.getLatestActive, { type })      → activeJob
 *   - useQuery(api.aiJobs.getStatus, { jobId })           → jobStatus
 */
function setupQueries(opts: { activeJob?: { jobId: Id<'aiJobs'> } | null; jobStatus?: unknown }) {
  mockUseQuery.mockImplementation((query: string) => {
    if (query === 'aiJobs:getLatestActive') return opts.activeJob ?? null;
    if (query === 'aiJobs:getStatus') return opts.jobStatus ?? null;
    return null;
  });
}

describe('useAiJobLifecycle', () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
    mockCapture.mockReset();
    mockIsCapturing.mockReset().mockReturnValue(true);
    sessionStorage.clear();
    localStorage.clear();
    // Analytics accepted: PostHog loads only for visitors who did.
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: true, preferences: false, timestamp: 1 }),
    );
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  function renderLifecycle(options: Partial<Parameters<typeof useAiJobLifecycle>[0]> = {}) {
    return renderHook(() => useAiJobLifecycle({ type: 'cvRoast', onComplete: vi.fn(), ...options }));
  }

  it('follows nothing when nothing is stored and no job runs', () => {
    setupQueries({ activeJob: null, jobStatus: null });
    const onComplete = vi.fn();
    const { result } = renderLifecycle({ onComplete });

    expect(result.current.jobId).toBe(null);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.status).toBe(null);
    expect(result.current.createdAt).toBeUndefined();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('resumes the job this tab started, stored under <type>.jobId', () => {
    sessionStorage.setItem(STORAGE_KEY, JOB_A);
    setupQueries({ activeJob: null, jobStatus: { status: 'processing', createdAt: 1_700_000_000_000 } });
    const { result } = renderLifecycle();

    expect(result.current.jobId).toBe(JOB_A);
    expect(result.current.isLoading).toBe(true);
    expect(result.current.status).toBe('processing');
    expect(result.current.createdAt).toBe(1_700_000_000_000);
  });

  it('adopts the job still running on the server and stores it for a reload', () => {
    setupQueries({ activeJob: { jobId: JOB_B }, jobStatus: { status: 'processing' } });
    const { result } = renderLifecycle();

    expect(result.current.jobId).toBe(JOB_B);
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(JOB_B);
  });

  it('settles an adopted job when it completes, after the server stops listing it as active', async () => {
    let active: { jobId: Id<'aiJobs'> } | null = { jobId: JOB_B };
    let status: unknown = { status: 'processing' };
    mockUseQuery.mockImplementation((query: string) => (query === 'aiJobs:getLatestActive' ? active : status));
    const onComplete = vi.fn();
    const { result, rerender } = renderLifecycle({ onComplete });
    await act(async () => {});
    expect(result.current.jobId).toBe(JOB_B);

    active = null;
    status = { status: 'completed', result: { ok: true }, resultId: 'roast_2' };
    rerender();
    await act(async () => {});

    expect(onComplete).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ jobId: JOB_B, resultId: 'roast_2' }));
    expect(result.current.jobId).toBe(null);
  });

  it('settles a completion once, with the saved row, and forgets the job', async () => {
    sessionStorage.setItem(STORAGE_KEY, JOB_A);
    const data = { answer: 42 };
    setupQueries({
      activeJob: null,
      jobStatus: { status: 'completed', result: data, modelUsed: 'gpt', resultId: 'roast_1' },
    });
    const onComplete = vi.fn();
    const { rerender } = renderLifecycle({ onComplete });
    await act(async () => {});

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ data, jobId: JOB_A, resultId: 'roast_1', modelUsed: 'gpt' });
    // Cleared, so a later visit does not replay the finished job.
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(null);

    rerender();
    await act(async () => {});
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('settles a failure once and forgets the job', async () => {
    sessionStorage.setItem(STORAGE_KEY, JOB_A);
    setupQueries({ activeJob: null, jobStatus: { status: 'failed', error: 'MALFORMED_TOOL_OUTPUT' } });
    const onComplete = vi.fn();
    const onFail = vi.fn();
    const { rerender } = renderLifecycle({ onComplete, onFail });
    await act(async () => {});
    rerender();
    await act(async () => {});

    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail).toHaveBeenCalledWith('MALFORMED_TOOL_OUTPUT');
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(null);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('follow() stores the new job and clear() forgets it', () => {
    setupQueries({ activeJob: null, jobStatus: null });
    const { result } = renderLifecycle();

    act(() => result.current.follow(JOB_A));
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(JOB_A);
    expect(result.current.jobId).toBe(JOB_A);

    act(() => result.current.clear());
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(null);
    expect(result.current.jobId).toBe(null);
  });

  it('with resumeFinished false, forgets a stored job that finished while the page was closed', async () => {
    sessionStorage.setItem(STORAGE_KEY, JOB_A);
    setupQueries({ activeJob: null, jobStatus: { status: 'completed', result: { ok: true }, resultId: 'r1' } });
    const onComplete = vi.fn();
    renderLifecycle({ onComplete, resumeFinished: false });
    await act(async () => {});

    expect(onComplete).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe(null);
  });

  it('with resumeFinished false, still settles a job it saw running', async () => {
    let status: unknown = { status: 'processing' };
    mockUseQuery.mockImplementation((query: string) => (query === 'aiJobs:getStatus' ? status : null));
    sessionStorage.setItem(STORAGE_KEY, JOB_A);
    const onComplete = vi.fn();
    const { rerender } = renderLifecycle({ onComplete, resumeFinished: false });
    await act(async () => {});

    status = { status: 'completed', result: { ok: true }, resultId: 'r1' };
    rerender();
    await act(async () => {});

    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ jobId: JOB_A, resultId: 'r1' }));
  });

  it('tracks feature_used and feature_first_use on completion', async () => {
    setupQueries({ activeJob: { jobId: JOB_A }, jobStatus: { status: 'completed', result: { ok: true } } });
    renderLifecycle();
    await act(async () => {});

    await waitFor(() => expect(mockCapture).toHaveBeenCalledTimes(2));
    expect(mockCapture).toHaveBeenCalledWith('feature_used', { feature: 'cvRoast', job_id: JOB_A });
    expect(mockCapture).toHaveBeenCalledWith('feature_first_use', { feature: 'cvRoast', job_id: JOB_A });
  });

  it('never loads PostHog for a visitor who declined analytics', async () => {
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: 1 }),
    );
    setupQueries({ activeJob: { jobId: JOB_A }, jobStatus: { status: 'completed', result: { ok: true } } });
    const onComplete = vi.fn();
    renderLifecycle({ onComplete });
    await act(async () => {});

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(mockIsCapturing).not.toHaveBeenCalled();
    expect(localStorage.getItem('toptech-feature-first-use')).toBeNull();
  });

  it('leaves the first use unmarked without analytics consent', async () => {
    mockIsCapturing.mockReturnValue(false);
    setupQueries({ activeJob: { jobId: JOB_A }, jobStatus: { status: 'completed', result: { ok: true } } });
    const onComplete = vi.fn();
    renderLifecycle({ onComplete });
    await act(async () => {});
    await waitFor(() => expect(mockIsCapturing).toHaveBeenCalled());

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(mockCapture).not.toHaveBeenCalled();
    expect(localStorage.getItem('toptech-feature-first-use')).toBeNull();
  });

  it('still fires onComplete when storage is full', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key) => {
      if (key === 'toptech-feature-first-use') throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    setupQueries({ activeJob: { jobId: JOB_A }, jobStatus: { status: 'completed', result: { ok: true } } });
    const onComplete = vi.fn();
    renderLifecycle({ onComplete });
    await act(async () => {});
    await waitFor(() => expect(mockCapture).toHaveBeenCalled());
    setItem.mockRestore();

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith('feature_used', { feature: 'cvRoast', job_id: JOB_A });
    expect(mockCapture).not.toHaveBeenCalledWith('feature_first_use', expect.anything());
  });
});
