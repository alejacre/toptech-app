'use client';

import { useCallback, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import type { Locale } from '@/i18n/routing';
import { useAiJob } from '@/hooks/use-ai-job';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { apiErrorFromBody, isPlanLimitError } from '@/lib/api/api-error';
import { resolveAiJobErrorKey } from '@/lib/utils/ai-job-error-copy';
import { AI_JOB_ERRORS } from '@/lib/constants/ai-job-errors';
import type { ResumeAssistOutput } from '@/lib/ai/utils/validate-resume-assist';

export interface AssistRequest {
  target: string;
  currentText: string;
  kind?: 'improve' | 'tailor';
  instruction?: string;
  jobApplicationId?: string;
  /** A pasted posting to tailor towards (with `kind: 'tailor'`). */
  offerText?: string;
  /** Answers to a questions job, which also paid for this rewrite. */
  answers?: Array<{ question: string; answer: string }>;
  questionsJobId?: Id<'aiJobs'>;
}

export type AssistPhase = 'idle' | 'requesting' | 'running' | 'ready' | 'error';

/**
 * One assist at a time per document: request a job for a target, watch it
 * through `useAiJob`, and hand the surviving proposals to the panel. The
 * charge happens server-side when the job completes, so a failure here means
 * nothing was spent.
 */
export function useResumeAssist(documentId: Id<'resumeDocuments'>) {
  const locale = useLocale() as Locale;
  const t = useTranslations('tools.resumeBuilder.assist');
  const tErrors = useTranslations('errors');
  const reportError = useErrorReporter();

  const [request, setRequest] = useState<AssistRequest | null>(null);
  const [jobId, setJobId] = useState<Id<'aiJobs'> | null>(null);
  const [phase, setPhase] = useState<AssistPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<ResumeAssistOutput['proposals']>([]);

  const job = useAiJob<ResumeAssistOutput>(jobId, {
    onComplete: (data) => {
      setProposals(Array.isArray(data.proposals) ? data.proposals : []);
      setPhase('ready');
    },
    onFail: (jobError) => {
      // Malformed here means every proposal failed the grounding gate: say so, and that nothing was charged.
      setError(jobError === AI_JOB_ERRORS.malformedToolOutput ? t('failed') : tErrors(resolveAiJobErrorKey(jobError)));
      setPhase('error');
    },
  });

  const start = useCallback(
    async (next: AssistRequest) => {
      if (phase === 'requesting' || phase === 'running') return;
      setRequest(next);
      setProposals([]);
      setError(null);
      setJobId(null);
      setPhase('requesting');
      try {
        const response = await fetch('/api/resume/assist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            documentId,
            target: next.target,
            kind: next.kind ?? 'improve',
            instruction: next.instruction,
            jobApplicationId: next.jobApplicationId,
            offerText: next.offerText?.trim() || undefined,
            answers: next.answers?.length ? next.answers : undefined,
            questionsJobId: next.questionsJobId,
            locale,
          }),
        });
        const json = await response.json();
        if (!response.ok || !json.success) throw apiErrorFromBody(json, 'assist failed');
        setJobId(json.jobId as Id<'aiJobs'>);
        setPhase('running');
      } catch (err) {
        setError(tErrors(isPlanLimitError(err) ? 'planLimit.message' : 'jobError.generic'));
        setPhase('error');
        // No uses left is a plan state, not a failure to report.
        if (!isPlanLimitError(err)) {
          reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_assist' });
        }
      }
    },
    [phase, documentId, locale, tErrors, reportError],
  );

  /**
   * Run the last request again. A failed prepaid rewrite keeps its questions job (the server
   * allows a few attempts); once one was delivered that payment is used, so another try is a
   * normal assist without the answers, which only come with their questions job.
   */
  const retry = useCallback(() => {
    if (!request) return;
    void start(
      phase === 'ready' && request.questionsJobId
        ? { ...request, questionsJobId: undefined, answers: undefined }
        : request,
    );
  }, [request, phase, start]);

  const close = useCallback(() => {
    setRequest(null);
    setJobId(null);
    setProposals([]);
    setError(null);
    setPhase('idle');
  }, []);

  return {
    request,
    phase,
    error,
    proposals,
    start,
    retry,
    close,
    jobStatus: job.status,
    jobStartedAt: job.createdAt,
  };
}
