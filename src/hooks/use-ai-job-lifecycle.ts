'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { getCookieConsent } from '@/lib/consent';
import { loadPostHog } from '@/lib/posthog-lazy';
import { useAiJob } from './use-ai-job';

const FEATURE_FIRST_USE_KEY = 'toptech-feature-first-use';

function getFirstUseSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(FEATURE_FIRST_USE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

/**
 * Records the first use of `feature` and says whether this was it. Storage
 * that is full or blocked counts as not first use, so nothing here can stop
 * the job's `onComplete`.
 */
function markFirstUse(feature: string): boolean {
  const set = getFirstUseSet();
  if (set.has(feature)) return false;
  set.add(feature);
  try {
    window.localStorage.setItem(FEATURE_FIRST_USE_KEY, JSON.stringify(Array.from(set)));
    return true;
  } catch {
    return false;
  }
}

function aiJobStorageKey(type: string): string {
  return `${type}.jobId`;
}

function readStoredJobId(type: string): Id<'aiJobs'> | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(aiJobStorageKey(type)) as Id<'aiJobs'> | null;
}

interface AiJobCompletion<T> {
  data: T;
  jobId: Id<'aiJobs'>;
  /** Feature row the server persisted from this result; absent for sub-step jobs. */
  resultId: string | undefined;
  modelUsed: string | undefined;
}

export interface UseAiJobLifecycleOptions<T> {
  /** The aiJobs type; also names the sessionStorage key (`<type>.jobId`). */
  type: string;
  onComplete: (completion: AiJobCompletion<T>) => void | Promise<void>;
  onFail?: (error: string | undefined) => void;
  /**
   * Whether a job that settled while the page was closed still settles here
   * when the page finds it stored (default). False for a page whose completion
   * navigates away: an old run must not pull a later visit to its result.
   */
  resumeFinished?: boolean;
}

/**
 * Follows one AI job of `type` for a page, across reloads:
 *   - resume rule: the job this tab started (kept in sessionStorage until it
 *     settles) or, failing that, the account's job of this type still running
 *     on the server (`aiJobs.getLatestActive`);
 *   - `onComplete` / `onFail` fire once per job, after which the stored id is
 *     cleared, so a later visit never replays a finished job;
 *   - a completion reports `feature_used` / `feature_first_use`.
 */
export function useAiJobLifecycle<T = Record<string, unknown>>({
  type,
  onComplete,
  onFail,
  resumeFinished = true,
}: UseAiJobLifecycleOptions<T>) {
  const storageKey = aiJobStorageKey(type);
  const [explicitJobId, setExplicitJobId] = useState<Id<'aiJobs'> | null>(() => readStoredJobId(type));

  const activeJob = useQuery(api.aiJobs.getLatestActive, { type });
  // A job adopted from the server becomes the followed job: once it settles,
  // `getLatestActive` answers null, and the settle still needs its id.
  if (!explicitJobId && activeJob?.jobId) setExplicitJobId(activeJob.jobId);
  const jobId = explicitJobId ?? activeJob?.jobId ?? null;

  const onCompleteRef = useRef(onComplete);
  const onFailRef = useRef(onFail);
  useEffect(() => {
    onCompleteRef.current = onComplete;
    onFailRef.current = onFail;
  });

  const forget = useCallback(() => {
    sessionStorage.removeItem(storageKey);
    setExplicitJobId(null);
  }, [storageKey]);

  // Jobs this page saw running (or started): the ones a `resumeFinished: false` page settles.
  const seenRunningRef = useRef(new Set<string>());

  const job = useAiJob<T>(jobId, {
    onComplete: (data, modelUsed, settledJobId, resultId) => {
      forget();
      if (!resumeFinished && !seenRunningRef.current.has(settledJobId)) return;
      // Without analytics consent nothing is captured, and the first use stays unmarked
      // so it is still reported once the visitor accepts.
      if (getCookieConsent()?.analytics) {
        void loadPostHog().then(({ capture, isCapturing }) => {
          if (!isCapturing()) return;
          capture('feature_used', { feature: type, job_id: settledJobId });
          if (markFirstUse(type)) capture('feature_first_use', { feature: type, job_id: settledJobId });
        });
      }
      void onCompleteRef.current({ data, jobId: settledJobId, resultId, modelUsed });
    },
    onFail: (error, settledJobId) => {
      forget();
      if (!resumeFinished && !seenRunningRef.current.has(settledJobId)) return;
      onFailRef.current?.(error);
    },
  });

  const running = job.status === 'pending' || job.status === 'processing';
  // A job adopted from the server is stored too, so a reload keeps following it.
  useEffect(() => {
    if (!jobId || !running) return;
    seenRunningRef.current.add(jobId);
    sessionStorage.setItem(storageKey, jobId);
  }, [jobId, running, storageKey]);

  /** Follow a job this page just created. */
  const follow = useCallback(
    (id: Id<'aiJobs'>) => {
      seenRunningRef.current.add(id);
      sessionStorage.setItem(storageKey, id);
      setExplicitJobId(id);
    },
    [storageKey],
  );

  return {
    jobId,
    follow,
    /** Stop following the current job (it keeps running on the server). */
    clear: forget,
    isLoading: job.isLoading,
    status: job.status,
    createdAt: job.createdAt,
  };
}
