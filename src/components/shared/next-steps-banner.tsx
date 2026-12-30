'use client';

import { useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { nextToolAfterResult, toolHrefForJob, type ToolId } from '@/lib/tool-catalogue';
import { NextStepLink } from './next-step-link';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';

/** Copy under `shared.nextSteps`, per tool whose result shows the banner. */
const MESSAGE_KEYS: Partial<Record<ToolId, string>> = {
  coverLetter: 'coverLetter',
  mockInterview: 'mockInterview',
  resumeBuilder: 'resume',
};

interface NextStepsBannerProps {
  /** Which tool was just completed */
  completedTool: ToolId;
  /**
   * The job application the result belongs to: the link opens the next tool
   * for it, and the banner hides once that step is done for the job. Omitted:
   * the result is not about a job, so the banner links to the next tool itself.
   * `null`: the page has no job for this result and shows no banner.
   */
  jobId?: Id<'jobApplications'> | null;
}

/** Banner shown after a tool result, suggesting the next logical step (the catalogue's `nextAfterResult`). */
export function NextStepsBanner({ completedTool, jobId }: NextStepsBannerProps) {
  const t = useTranslations('shared.nextSteps');
  const next = nextToolAfterResult(completedTool);
  const prepStatus = useQuery(api.jobApplications.getPreparationStatus, jobId ? { id: jobId } : 'skip');

  const messageKey = MESSAGE_KEYS[completedTool];
  if (jobId === null || !next || !messageKey) return null;

  // If the suggested next step is already done for this job, don't show
  if (jobId && next.prepKey && prepStatus?.[next.prepKey]) return null;

  return (
    <NextStepLink href={toolHrefForJob(next, jobId)} className="mt-6">
      {t(messageKey)}
    </NextStepLink>
  );
}
