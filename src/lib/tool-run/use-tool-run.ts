'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useConvexAuth, useQuery, type OptionalRestArgsOrSkip } from 'convex/react';
import type { FunctionReference, FunctionReturnType } from 'convex/server';
import { useTranslations } from 'next-intl';
import type { Id } from '../../../convex/_generated/dataModel';
import type { AiJobStatus } from '@/hooks/use-ai-job';
import { useAiJobLifecycle } from '@/hooks/use-ai-job-lifecycle';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { ApiError, PLAN_LIMIT_CODE } from '@/lib/api/api-error';
import { getTool, type ToolId } from '@/lib/tool-catalogue';
import { aiJobErrorKey, TOOL_REQUEST_ERRORS, type AiJobErrorOverrides } from '@/lib/utils/ai-job-error-copy';

/** What a tool page shows: its form, the job's progress, or the saved result. */
export type ToolRunView = 'form' | 'loading' | 'result';

/**
 * A failure the page words itself (an unreadable file, a missing field),
 * already translated. Shown as is and not reported as a bug.
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingError';
  }
}

/** A request body: JSON-serialisable fields, or a multipart form for file uploads. */
export type ToolRunBody = Record<string, unknown> | FormData;

interface ToolRunCompletion {
  /** The feature row the server saved from the run. */
  resultId: string;
  /** The job's result as stored on the job. */
  data: unknown;
}

/** The tool's `getById` query: the saved row by id, null when missing or not the caller's. */
type ResultQuery = FunctionReference<'query', 'public', { id: string }>;

export interface UseToolRunOptions<Q extends ResultQuery> {
  tool: ToolId;
  /** Route that creates the run's aiJob (`POST`, answers `{ success, jobId }`). */
  endpoint: string;
  /** Query that loads the saved row the result view shows. */
  resultQuery: Q;
  /** Full message key for a failure with no more specific copy. */
  fallbackErrorKey: string;
  /** Per-code full message keys that replace the generic ones. */
  errorKeys?: AiJobErrorOverrides;
  /** Runs once when the run's result is saved (analytics, follow-up uploads, navigation). */
  onComplete?: (completion: ToolRunCompletion) => void;
}

function requestErrorCode(status: number, body: { code?: unknown; errorKey?: unknown } | null): string | undefined {
  if (status === 413) return TOOL_REQUEST_ERRORS.payloadTooLarge;
  if (typeof body?.code === 'string') return body.code;
  if (typeof body?.errorKey === 'string') return body.errorKey;
  if (status === 429) return TOOL_REQUEST_ERRORS.rateLimited;
  return undefined;
}

/** sessionStorage key of the run's settled result, so a reload shows it again. */
function toolResultStorageKey(aiJobType: string): string {
  return `${aiJobType}.resultId`;
}

const noSubscription = () => () => {};

/** The tab's stored result id; null on the server and during hydration. */
function useStoredResultId(key: string): string | null {
  return useSyncExternalStore(
    noSubscription,
    () => sessionStorage.getItem(key),
    () => null,
  );
}

interface JobProgress {
  status: AiJobStatus | null;
  startedAt: number | undefined;
}

/**
 * One run of an AI tool from its page: create the job, follow it across
 * reloads, and settle on the saved row (`row`), a plan-limit notice or an
 * error copy. The settled result survives a reload of the tab (without
 * replaying the job) until the page resets or starts another run.
 *
 * The create call is never retried: the route may have created the job (and
 * spent a use) even when the response is lost. A reload instead finds the job
 * through the lifecycle's resume rule.
 */
export function useToolRun<Q extends ResultQuery>({
  tool,
  endpoint,
  resultQuery,
  fallbackErrorKey,
  errorKeys,
  onComplete,
}: UseToolRunOptions<Q>) {
  const entry = getTool(tool);
  if (!entry.aiJobType) throw new Error(`${tool} has no aiJob type`);
  const resultKey = toolResultStorageKey(entry.aiJobType);
  const t = useTranslations();
  const reportError = useErrorReporter();
  const storedId = useStoredResultId(resultKey);
  // Before the session is in, a row query answers null for anyone: wait for it.
  const { isLoading: authLoading, isAuthenticated } = useConvexAuth();

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planLimited, setPlanLimited] = useState(false);
  // undefined: nothing settled or reset in this page yet, so the tab's stored result stands.
  const [settledId, setSettledId] = useState<string | null | undefined>(undefined);
  const resultId = settledId === undefined ? storedId : settledId;

  const rowArgs = (resultId && isAuthenticated ? [{ id: resultId }] : ['skip']) as OptionalRestArgsOrSkip<Q>;
  const row = useQuery(resultQuery, ...rowArgs) as FunctionReturnType<Q> | undefined;

  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  const messageFor = useCallback(
    (code: string | undefined) => t(aiJobErrorKey(code, { default: fallbackErrorKey, ...errorKeys })),
    [t, fallbackErrorKey, errorKeys],
  );

  const showResult = useCallback(
    (id: string | null) => {
      setSettledId(id);
      if (id) sessionStorage.setItem(resultKey, id);
      else sessionStorage.removeItem(resultKey);
    },
    [resultKey],
  );

  const lifecycle = useAiJobLifecycle({
    type: entry.aiJobType,
    onComplete: ({ resultId: id, data }) => {
      setSubmitting(false);
      if (!id) {
        setError(messageFor(undefined));
        return;
      }
      showResult(id);
      onCompleteRef.current?.({ resultId: id, data });
    },
    onFail: (code) => {
      setSubmitting(false);
      setError(messageFor(code));
    },
  });

  // The lifecycle forgets a job once it settles; its progress stays on the
  // loading view until the saved row is in.
  const [lastJob, setLastJob] = useState<JobProgress>({ status: null, startedAt: undefined });
  const jobRunning = lifecycle.status === 'pending' || lifecycle.status === 'processing';
  if (jobRunning && (lifecycle.status !== lastJob.status || lifecycle.createdAt !== lastJob.startedAt)) {
    setLastJob({ status: lifecycle.status, startedAt: lifecycle.createdAt });
  }

  // A stored result whose row is gone (deleted from the history) is dropped.
  useEffect(() => {
    if (isAuthenticated && resultId && row === null) sessionStorage.removeItem(resultKey);
  }, [isAuthenticated, resultId, row, resultKey]);

  const busy = submitting || lifecycle.isLoading;
  // `busy` comes from the last render; a second click before the next one must not post again.
  const startingRef = useRef(false);

  const start = useCallback(
    async (buildBody: () => ToolRunBody | Promise<ToolRunBody>) => {
      if (busy || startingRef.current) return;
      startingRef.current = true;
      setSubmitting(true);
      setError(null);
      setPlanLimited(false);
      showResult(null);

      let phase = 'prepare';
      try {
        const body = await buildBody();
        phase = 'api_call';
        const response = await fetch(endpoint, {
          method: 'POST',
          ...(body instanceof FormData
            ? { body }
            : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
        });
        const data = (await response.json().catch(() => null)) as {
          success?: boolean;
          jobId?: string;
          code?: unknown;
          errorKey?: unknown;
        } | null;
        if (!response.ok || !data?.success) {
          const code = requestErrorCode(response.status, data);
          throw new ApiError(`${endpoint} answered ${response.status}`, code);
        }
        if (!data.jobId) throw new ApiError(`${endpoint} answered without a job`);
        lifecycle.follow(data.jobId as Id<'aiJobs'>);
        setSubmitting(false);
      } catch (err) {
        setSubmitting(false);
        if (err instanceof ApiError && err.code === PLAN_LIMIT_CODE) {
          setPlanLimited(true);
          return;
        }
        if (err instanceof UserFacingError) {
          setError(err.message);
          return;
        }
        setError(messageFor(err instanceof ApiError ? err.code : undefined));
        reportError({
          feature: entry.billingKey ?? tool,
          errorType: phase === 'prepare' ? 'parse_error' : 'api_error',
          error: err,
          phase,
        });
      } finally {
        startingRef.current = false;
      }
    },
    [busy, endpoint, entry.billingKey, lifecycle, messageFor, reportError, showResult, tool],
  );

  /** Dismiss the error and keep the form, so the user can submit again. */
  const retry = useCallback(() => {
    setError(null);
    lifecycle.clear();
  }, [lifecycle]);

  /** Back to an empty run (the page resets its own form). */
  const reset = useCallback(() => {
    // The button sits at the end of a long result: the form opens at the top.
    window.scrollTo({ top: 0 });
    setError(null);
    setPlanLimited(false);
    showResult(null);
    lifecycle.clear();
  }, [lifecycle, showResult]);

  const hasRow = resultId !== null && row !== undefined && row !== null;
  const waitingForRow = resultId !== null && row === undefined && (authLoading || isAuthenticated);
  const view: ToolRunView = hasRow ? 'result' : busy || waitingForRow ? 'loading' : 'form';

  return {
    view,
    start,
    busy,
    error,
    planLimited,
    resultId,
    /** The saved result the result view shows; set whenever `view` is 'result'. */
    row: hasRow ? (row as NonNullable<FunctionReturnType<Q>>) : null,
    retry,
    reset,
    jobStatus: waitingForRow ? lastJob.status : lifecycle.status,
    jobStartedAt: waitingForRow ? lastJob.startedAt : lifecycle.createdAt,
  };
}

export type ToolRun = ReturnType<typeof useToolRun>;
