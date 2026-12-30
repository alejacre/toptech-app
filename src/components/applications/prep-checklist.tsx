'use client';

import { Check, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { JOB_PREP_TOOLS, toolHrefForJob, type PrepKey } from '@/lib/tool-catalogue';
import type { Id } from '../../../convex/_generated/dataModel';

export type PrepStatus = Record<PrepKey, boolean> & { completedCount: number };

interface PrepChecklistProps {
  jobId: Id<'jobApplications'>;
  prep: PrepStatus;
}

/**
 * The preparation tools of one application, each with its state and a link that opens it.
 */
export function PrepChecklist({ jobId, prep }: PrepChecklistProps) {
  const t = useTranslations('tools.jobTracker.prep');
  const tStates = useTranslations('jobSearch.workspace.states');

  return (
    <ul className="divide-y divide-border">
      {JOB_PREP_TOOLS.map((tool) => {
        const { prepKey, icon: Icon } = tool;
        const done = prep[prepKey];

        return (
          <li key={prepKey}>
            <Link
              href={toolHrefForJob(tool, jobId)}
              className="flex min-h-11 items-center gap-3 text-sm text-foreground hover:text-accent-link"
            >
              {done ? (
                <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <span className="flex-1">
                {t(prepKey)}
                {done && <span className="sr-only">, {tStates('done')}</span>}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
