import { useEffect, useRef, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import { AI_JOB_ERRORS } from '@/lib/constants/ai-job-errors';

/** Persisted job state as stored in `aiJobs.status` (see convex/schema.ts). */
export type AiJobStatus = Doc<'aiJobs'>['status'];

/**
 * Client-side safety net: if a job is still active after this long, treat it as
 * failed locally so the UI never spins forever. Kept above the server watchdog
 * window (aiJobs.STUCK_JOB_TIMEOUT_MS = 8 min) so the server normally settles
 * the job first; this only fires if reactivity is interrupted.
 */
const CLIENT_JOB_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

export interface UseAiJobCallbacks<T> {
  /** Fires once per jobId when the job completes with a result. */
  onComplete?: (data: T, modelUsed: string | undefined, jobId: Id<'aiJobs'>, resultId: string | undefined) => void;
  /** Fires once per jobId when the job fails on the server or times out locally. */
  onFail?: (error: string | undefined, jobId: Id<'aiJobs'>) => void;
}

export function useAiJob<T = Record<string, unknown>>(jobId: Id<'aiJobs'> | null, callbacks?: UseAiJobCallbacks<T>) {
  const status = useQuery(api.aiJobs.getStatus, jobId ? { jobId } : 'skip');

  // status is undefined while query is loading, null if job not found
  const isQueryLoading = jobId !== null && status === undefined;
  const serverActive = status?.status === 'pending' || status?.status === 'processing';

  // Track when the active job started so we can locally time it out. Store which
  // job timed out (rather than a bare boolean) so a new jobId makes the derived
  // `timedOut` false automatically — no reset setter on prop change needed.
  const [timedOutJobId, setTimedOutJobId] = useState<Id<'aiJobs'> | null>(null);
  const startRef = useRef<{ jobId: Id<'aiJobs'>; startedAt: number } | null>(null);

  useEffect(() => {
    if (!jobId || !serverActive) {
      startRef.current = null;
      return;
    }
    if (startRef.current?.jobId !== jobId) startRef.current = { jobId, startedAt: Date.now() };
    const remaining = CLIENT_JOB_TIMEOUT_MS - (Date.now() - startRef.current.startedAt);
    const timer = setTimeout(() => setTimedOutJobId(jobId), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [jobId, serverActive]);

  const timedOut = serverActive && timedOutJobId === jobId;
  const isActive = serverActive && !timedOut;
  const isFailed = status?.status === 'failed' || (serverActive && timedOut);

  // A machine code for the caller to word (`aiJobErrorKey`); never shown as is.
  const error = status?.error ?? (timedOut ? AI_JOB_ERRORS.timeout : undefined);

  const isCompleted = status?.status === 'completed';
  const data = status?.result as T | undefined;
  const modelUsed = status?.modelUsed;
  const resultId = status?.resultId;

  // Settle callbacks are the event boundary between the Convex subscription and
  // the caller's state, so they fire once per jobId and read the latest closure
  // through refs (listing them as deps would re-fire on every render).
  const onCompleteRef = useRef(callbacks?.onComplete);
  const onFailRef = useRef(callbacks?.onFail);
  useEffect(() => {
    onCompleteRef.current = callbacks?.onComplete;
    onFailRef.current = callbacks?.onFail;
  });
  const settledJobIdRef = useRef<Id<'aiJobs'> | null>(null);
  useEffect(() => {
    if (!jobId || settledJobIdRef.current === jobId) return;
    if (isCompleted && data !== undefined) {
      settledJobIdRef.current = jobId;
      onCompleteRef.current?.(data, modelUsed, jobId, resultId);
    } else if (isFailed) {
      settledJobIdRef.current = jobId;
      onFailRef.current?.(error, jobId);
    }
  }, [jobId, isCompleted, isFailed, data, modelUsed, resultId, error]);

  return {
    isLoading: isQueryLoading || isActive,
    isCompleted,
    isFailed,
    data,
    error,
    modelUsed,
    status: timedOut && serverActive ? 'failed' : (status?.status ?? null),
    type: status?.type,
    /** Id of the feature row the server persisted from this job's result. */
    resultId,
    // Server timestamps so the UI can show real job state instead of a
    // simulated progress bar (ADR 0002).
    createdAt: status?.createdAt,
    completedAt: status?.completedAt,
  };
}
