'use client';

import { useState } from 'react';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAiJob } from '@/hooks/use-ai-job';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import {
  applicationFieldsFromPosting,
  parseExtractedJob,
  type PostingApplicationFields,
} from '@/lib/job-search/extracted-job';

/** Where the posting comes from: a public URL the server fetches, or its pasted text. */
export type PostingSource = { url: string } | { text: string };

/** `fetch`: the server could not read the URL (the user can paste the text instead). */
type PostingImportError = 'fetch' | 'generic';

type ImportState = 'idle' | 'importing' | 'imported' | PostingImportError;

/**
 * Imports a job posting through /api/extract-job and its aiJob, and hands the
 * application fields it states to `onImported`.
 */
export function useJobPostingImport(onImported: (fields: PostingApplicationFields) => void) {
  const [state, setState] = useState<ImportState>('idle');
  const [jobId, setJobId] = useState<Id<'aiJobs'> | null>(null);
  const reportError = useErrorReporter();

  useAiJob<unknown>(jobId, {
    onComplete: (data) => {
      onImported(applicationFieldsFromPosting(parseExtractedJob(data)));
      setState('imported');
      setJobId(null);
    },
    onFail: () => {
      setState('generic');
      setJobId(null);
    },
  });

  async function start(source: PostingSource): Promise<void> {
    if (state === 'importing') return;
    setState('importing');
    try {
      const res = await fetch('/api/extract-job', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(source),
      });
      const json = (await res.json()) as { success?: boolean; jobId?: string; error?: string };
      if (!json.success || !json.jobId) {
        setState(json.error === 'fetch_failed' ? 'fetch' : 'generic');
        return;
      }
      setJobId(json.jobId as Id<'aiJobs'>);
    } catch (err) {
      setState('generic');
      reportError({ feature: 'jobTracker', errorType: 'api_error', error: err, phase: 'job_extraction' });
    }
  }

  return {
    start,
    importing: state === 'importing',
    imported: state === 'imported',
    error: state === 'fetch' || state === 'generic' ? state : null,
    /** Forget the last outcome, e.g. once the user edits the source. */
    resetFeedback: () => setState((current) => (current === 'importing' ? current : 'idle')),
  };
}
