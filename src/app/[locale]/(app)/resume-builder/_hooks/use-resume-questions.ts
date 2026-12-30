'use client';

import { useCallback, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import type { Locale } from '@/i18n/routing';
import { useAiJob } from '@/hooks/use-ai-job';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { apiErrorFromBody, isPlanLimitError } from '@/lib/api/api-error';
import { resolveAiJobErrorKey } from '@/lib/utils/ai-job-error-copy';
import type { ResumeQuestionsOutput } from '@/lib/ai/utils/validate-resume-questions';

export type QuestionsPhase = 'idle' | 'requesting' | 'running' | 'ready' | 'error';

export interface QuestionsRequest {
  target: string;
  currentText: string;
  /** Steer for the rewrite that follows (e.g. "turn these notes into achievements"). */
  instruction?: string;
}

/**
 * "Ask me to improve it": a questions job for one field (it pays the assist),
 * whose id the rewrite then carries so it is not charged again.
 */
export function useResumeQuestions(documentId: Id<'resumeDocuments'>) {
  const locale = useLocale() as Locale;
  const tErrors = useTranslations('errors');
  const reportError = useErrorReporter();
  const [request, setRequest] = useState<QuestionsRequest | null>(null);
  const [jobId, setJobId] = useState<Id<'aiJobs'> | null>(null);
  const [phase, setPhase] = useState<QuestionsPhase>('idle');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<ResumeQuestionsOutput['questions']>([]);
  // Paid questions whose free rewrite was not used yet: closing the panel keeps them,
  // and asking again about the same field reopens them instead of paying again.
  const [unused, setUnused] = useState<{
    target: string;
    jobId: Id<'aiJobs'>;
    questions: ResumeQuestionsOutput['questions'];
  } | null>(null);

  useAiJob<ResumeQuestionsOutput>(jobId, {
    onComplete: (data) => {
      const list = Array.isArray(data.questions) ? data.questions : [];
      setQuestions(list);
      setPhase('ready');
      if (jobId && request) setUnused({ target: request.target, jobId, questions: list });
    },
    onFail: (jobError) => {
      setError(tErrors(resolveAiJobErrorKey(jobError)));
      setPhase('error');
    },
  });

  const start = useCallback(
    async (next: QuestionsRequest) => {
      if (phase === 'requesting' || phase === 'running') {
        // Asking again about the field still being asked about just shows it.
        if (request?.target === next.target) setVisible(true);
        return;
      }
      setVisible(true);
      if (unused && unused.target === next.target) {
        setRequest(next);
        setJobId(unused.jobId);
        setQuestions(unused.questions);
        setError(null);
        setPhase('ready');
        return;
      }
      setRequest(next);
      setQuestions([]);
      setError(null);
      setJobId(null);
      setPhase('requesting');
      try {
        const response = await fetch('/api/resume/questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documentId, target: next.target, locale }),
        });
        const json = await response.json();
        if (!response.ok || !json.success) throw apiErrorFromBody(json, 'questions failed');
        setJobId(json.jobId as Id<'aiJobs'>);
        setPhase('running');
      } catch (err) {
        setError(tErrors(isPlanLimitError(err) ? 'planLimit.message' : 'jobError.generic'));
        setPhase('error');
        // No uses left is a plan state, not a failure to report.
        if (!isPlanLimitError(err)) {
          reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_questions' });
        }
      }
    },
    [phase, unused, request, documentId, locale, tErrors, reportError],
  );

  /**
   * Hide the panel. A job still running keeps running (it is paid either way)
   * and its questions stay available for that field.
   */
  const close = useCallback(() => {
    setVisible(false);
    if (phase === 'requesting' || phase === 'running') return;
    setRequest(null);
    setJobId(null);
    setQuestions([]);
    setError(null);
    setPhase('idle');
  }, [phase]);

  /** The free rewrite is being used: these questions cannot be reopened for another one. */
  const consume = useCallback(() => setUnused(null), []);

  const open = visible && request !== null && phase !== 'idle';

  return { request, phase, error, questions, jobId, open, start, close, consume };
}
