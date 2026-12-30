'use client';

import { useCallback, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useConvex, useMutation } from 'convex/react';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import type { Locale } from '@/i18n/routing';
import type { ResumeCareerLevel } from '../../../../../../convex/lib/resumeDocumentValidators';
import { useAiJobLifecycle } from '@/hooks/use-ai-job-lifecycle';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { apiErrorFromBody, isPlanLimitError } from '@/lib/api/api-error';
import { parseCV, extractCVPageAsImage } from '@/lib/parsers/pdf-parser';
import { resolveExtractSource, type ExtractSource } from '@/lib/resume/cv-intake';
import { resolveAiJobErrorKey } from '@/lib/utils/ai-job-error-copy';
import { analytics } from '@/lib/analytics';

export type { ExtractSource };

/** Where the new CV aims; stored on the document so the editor and review follow it. */
export interface ExtractSettings {
  targetRole?: string;
  careerLevel?: ResumeCareerLevel;
}

interface PendingMeta extends ExtractSettings {
  title: string;
  roastId?: Id<'cvRoasts'>;
}

/**
 * Drives "create my CV": parse or reference the source, start the
 * `resumeExtract` job, and on completion turn the server-stored result into a
 * document the user is sent to review. Reloads resume via the job lifecycle.
 */
export function useResumeExtract() {
  const locale = useLocale() as Locale;
  const t = useTranslations('tools.resumeBuilder.errors');
  const tErrors = useTranslations('errors');
  const router = useRouter();
  const reportError = useErrorReporter();
  const convex = useConvex();
  const createFromExtraction = useMutation(api.resumeDocuments.createFromExtraction);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Remembered so a completed job can be turned into a document after a reload.
  const [pendingMeta, setPendingMeta] = useState<PendingMeta>(() => {
    if (typeof window === 'undefined') return { title: '' };
    try {
      return JSON.parse(sessionStorage.getItem('resumeExtract.meta') ?? '{"title":""}');
    } catch {
      return { title: '' };
    }
  });

  const job = useAiJobLifecycle<unknown>({
    type: 'resumeExtract',
    onComplete: async ({ jobId }) => {
      try {
        const id = await createFromExtraction({
          aiJobId: jobId,
          title: pendingMeta.title,
          locale,
          sourceRoastId: pendingMeta.roastId,
          targetRole: pendingMeta.targetRole || undefined,
          careerLevel: pendingMeta.careerLevel,
        });
        sessionStorage.removeItem('resumeExtract.meta');
        analytics.resumeBuilderCompleted();
        // Opens on the review: first check what was read, then improve it.
        router.push(`/resume-builder/${id}?imported=1`);
      } catch (err) {
        setError(t('createFailed'));
        reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_create' });
      } finally {
        setSubmitting(false);
      }
    },
    onFail: (jobError) => {
      setSubmitting(false);
      setError(tErrors(resolveAiJobErrorKey(jobError, { default: 'jobError.generic' })));
    },
  });

  const start = useCallback(
    async (source: ExtractSource, title: string, settings: ExtractSettings = {}) => {
      if (submitting || job.isLoading) return;
      setSubmitting(true);
      setError(null);
      analytics.resumeBuilderStarted();

      const meta: PendingMeta = { title, roastId: source.kind === 'roast' ? source.roastId : undefined, ...settings };
      setPendingMeta(meta);
      sessionStorage.setItem('resumeExtract.meta', JSON.stringify(meta));

      let resolved;
      try {
        resolved = await resolveExtractSource(source, {
          parseCV,
          extractPageImage: extractCVPageAsImage,
          getScannedRoastFile: (id) => convex.query(api.cvRoasts.getScannedSourceFile, { id }),
          fetchFile: async (url) => (await fetch(url)).blob(),
        });
      } catch (err) {
        resolved = { ok: false as const, reason: 'parseFailed' as const, error: err };
      }
      if (!resolved.ok) {
        setSubmitting(false);
        setError(resolved.reason === 'pageUnreadable' ? tErrors('validation.cvPageUnreadable') : t(resolved.reason));
        // An unreadable scan is the user's file, not a bug: only real parser failures are logged.
        if (resolved.error) {
          reportError({
            feature: 'resumeBuilder',
            errorType: 'parse_error',
            error: resolved.error,
            phase: 'pdf_parse',
          });
        }
        return;
      }
      const body = { locale, title, ...resolved.body };

      try {
        const response = await fetch('/api/resume/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = await response.json();
        if (!response.ok || !json.success) throw apiErrorFromBody(json, 'extract failed');
        job.follow(json.jobId as Id<'aiJobs'>);
      } catch (err) {
        setSubmitting(false);
        setError(isPlanLimitError(err) ? tErrors('planLimit.message') : t('extractFailed'));
        // No uses left is a plan state, not a failure to report.
        if (!isPlanLimitError(err)) {
          reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_extract' });
        }
      }
    },
    [submitting, job, locale, t, tErrors, reportError, convex],
  );

  const dismissError = useCallback(() => {
    setError(null);
    job.clear();
  }, [job]);

  return {
    start,
    error,
    dismissError,
    isLoading: submitting || job.isLoading,
    jobStatus: job.status,
    jobStartedAt: job.createdAt,
  };
}
