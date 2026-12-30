import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const { mockUseQuery } = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useQuery: mockUseQuery,
}));

// Mock the api reference so we don't need a running Convex instance
vi.mock('../../../convex/_generated/api', () => ({
  api: { aiJobs: { getStatus: 'aiJobs:getStatus' } },
}));

import { useAiJob } from '@/hooks/use-ai-job';
import type { Id } from '../../../convex/_generated/dataModel';

const JOB_ID = 'job_123' as Id<'aiJobs'>;

describe('useAiJob', () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('gives a replacement active job its full timeout window', () => {
    vi.useFakeTimers();
    mockUseQuery.mockReturnValue({ status: 'processing' });
    const onFail = vi.fn();
    const { result, rerender } = renderHook(({ id }) => useAiJob(id, { onFail }), {
      initialProps: { id: JOB_ID },
    });
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    const nextJob = 'job_new' as Id<'aiJobs'>;
    rerender({ id: nextJob });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.isLoading).toBe(true);
    expect(onFail).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(result.current.isFailed).toBe(true);
    expect(onFail).toHaveBeenCalledExactlyOnceWith('JOB_TIMEOUT', nextJob);
  });

  it('does not extend the timeout when a pending job starts processing', () => {
    vi.useFakeTimers();
    mockUseQuery.mockReturnValue({ status: 'pending' });
    const { result, rerender } = renderHook(() => useAiJob(JOB_ID));
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    mockUseQuery.mockReturnValue({ status: 'processing' });
    rerender();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.isFailed).toBe(true);
  });

  it('clears the safety timeout on completion and unmount', () => {
    vi.useFakeTimers();
    mockUseQuery.mockReturnValue({ status: 'processing' });
    const { rerender, unmount } = renderHook(() => useAiJob(JOB_ID));
    expect(vi.getTimerCount()).toBe(1);
    mockUseQuery.mockReturnValue({ status: 'completed', result: {} });
    rerender();
    expect(vi.getTimerCount()).toBe(0);
    mockUseQuery.mockReturnValue({ status: 'processing' });
    rerender();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns skip-state when jobId is null', () => {
    mockUseQuery.mockReturnValue(undefined);
    const { result } = renderHook(() => useAiJob(null));
    // jobId null → useQuery passed 'skip' → isQueryLoading is false
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isCompleted).toBe(false);
    expect(result.current.isFailed).toBe(false);
    expect(result.current.status).toBe(null);
  });

  it('isLoading=true while Convex query is loading', () => {
    mockUseQuery.mockReturnValue(undefined);
    const { result } = renderHook(() => useAiJob(JOB_ID));
    expect(result.current.isLoading).toBe(true);
  });

  it('isLoading=true when status is pending', () => {
    mockUseQuery.mockReturnValue({ status: 'pending' });
    const { result } = renderHook(() => useAiJob(JOB_ID));
    expect(result.current.isLoading).toBe(true);
    expect(result.current.status).toBe('pending');
  });

  it('isLoading=true when status is processing', () => {
    mockUseQuery.mockReturnValue({ status: 'processing' });
    const { result } = renderHook(() => useAiJob(JOB_ID));
    expect(result.current.isLoading).toBe(true);
    expect(result.current.status).toBe('processing');
  });

  it('isCompleted=true and exposes data when status is completed', () => {
    const resultData = { score: 87 };
    mockUseQuery.mockReturnValue({
      status: 'completed',
      result: resultData,
      modelUsed: 'claude-opus-4',
      type: 'cvRoast',
      resultId: 'roast_1',
    });
    const { result } = renderHook(() => useAiJob<typeof resultData>(JOB_ID));
    expect(result.current.isCompleted).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toEqual(resultData);
    expect(result.current.modelUsed).toBe('claude-opus-4');
    expect(result.current.type).toBe('cvRoast');
    expect(result.current.resultId).toBe('roast_1');
  });

  it('isFailed=true and exposes a mappable error code when status is failed', () => {
    mockUseQuery.mockReturnValue({
      status: 'failed',
      error: 'CV_TOO_LONG',
    });
    const { result } = renderHook(() => useAiJob(JOB_ID));
    expect(result.current.isFailed).toBe(true);
    expect(result.current.isCompleted).toBe(false);
    expect(result.current.error).toBe('CV_TOO_LONG');
  });

  it('passes the generic provider-failure code on for the caller to word', () => {
    mockUseQuery.mockReturnValue({ status: 'failed', error: 'PROVIDER_FAILURE' });
    const { result } = renderHook(() => useAiJob(JOB_ID));
    expect(result.current.isFailed).toBe(true);
    expect(result.current.error).toBe('PROVIDER_FAILURE');
  });

  it('exposes server timestamps so the UI can show real job state (ADR 0002)', () => {
    mockUseQuery.mockReturnValue({ status: 'processing', createdAt: 1_700_000_000_000 });
    const { result } = renderHook(() => useAiJob(JOB_ID));
    expect(result.current.createdAt).toBe(1_700_000_000_000);
    expect(result.current.completedAt).toBeUndefined();

    mockUseQuery.mockReturnValue({
      status: 'completed',
      result: {},
      createdAt: 1_700_000_000_000,
      completedAt: 1_700_000_045_000,
    });
    const { result: done } = renderHook(() => useAiJob(JOB_ID));
    expect(done.current.completedAt).toBe(1_700_000_045_000);
  });

  describe('settle callbacks', () => {
    it('fires onComplete once per jobId with the result, even across re-renders', () => {
      const onComplete = vi.fn();
      mockUseQuery.mockReturnValue({ status: 'completed', result: { score: 1 }, modelUsed: 'gpt-5' });
      const { rerender } = renderHook(() => useAiJob(JOB_ID, { onComplete }));
      rerender();
      rerender();
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(onComplete).toHaveBeenCalledWith({ score: 1 }, 'gpt-5', JOB_ID, undefined);
    });

    it('fires onFail once with the mappable error and never onComplete', () => {
      const onComplete = vi.fn();
      const onFail = vi.fn();
      mockUseQuery.mockReturnValue({ status: 'failed', error: 'CV_TOO_LONG' });
      const { rerender } = renderHook(() => useAiJob(JOB_ID, { onComplete, onFail }));
      rerender();
      expect(onFail).toHaveBeenCalledTimes(1);
      expect(onFail).toHaveBeenCalledWith('CV_TOO_LONG', JOB_ID);
      expect(onComplete).not.toHaveBeenCalled();
    });

    it('waits for the job to settle and fires again for a new jobId', () => {
      const onComplete = vi.fn();
      mockUseQuery.mockReturnValue({ status: 'processing' });
      const { rerender } = renderHook(({ id }) => useAiJob(id, { onComplete }), {
        initialProps: { id: JOB_ID },
      });
      expect(onComplete).not.toHaveBeenCalled();

      mockUseQuery.mockReturnValue({ status: 'completed', result: { n: 1 } });
      rerender({ id: JOB_ID });
      expect(onComplete).toHaveBeenCalledTimes(1);

      const nextJob = 'job_456' as Id<'aiJobs'>;
      mockUseQuery.mockReturnValue({ status: 'completed', result: { n: 2 } });
      rerender({ id: nextJob });
      expect(onComplete).toHaveBeenCalledTimes(2);
      expect(onComplete).toHaveBeenLastCalledWith({ n: 2 }, undefined, nextJob, undefined);
    });

    it('calls the latest callback closure, not the one from the first render', () => {
      const first = vi.fn();
      const second = vi.fn();
      mockUseQuery.mockReturnValue({ status: 'processing' });
      const { rerender } = renderHook(({ cb }) => useAiJob(JOB_ID, { onComplete: cb }), {
        initialProps: { cb: first },
      });
      mockUseQuery.mockReturnValue({ status: 'completed', result: {} });
      rerender({ cb: second });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  it('handles null (job not found) without crashing', () => {
    mockUseQuery.mockReturnValue(null);
    const { result } = renderHook(() => useAiJob(JOB_ID));
    // status null → not loading, not completed, not failed
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isCompleted).toBe(false);
    expect(result.current.isFailed).toBe(false);
    expect(result.current.status).toBe(null);
  });
});
