'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { cn } from '@/lib/utils';
import { isOpen } from '../../../convex/lib/jobApplicationStatus';

export type LinkableFeature = 'cvRoast' | 'coverLetter' | 'salary' | 'mockInterview';

/**
 * After a run that was not started from an application: "¿Es para <empresa>?".
 * Linking attaches the run to that application on the server, so its prep
 * checklist counts it. Renders nothing when there is no open application.
 */
export function LinkRunPrompt({
  feature,
  resultId,
  quiet = false,
  className,
}: {
  feature: LinkableFeature;
  resultId: string | null | undefined;
  /** Outline "yes" button, for views whose filled primary action is another one. */
  quiet?: boolean;
  className?: string;
}) {
  const t = useTranslations('jobSearch.linkRun');
  const jobs = useQuery(api.jobApplications.getMyRecentSummaries, resultId ? {} : 'skip');
  const link = useMutation(api.jobSearch.linkToolRun);
  const track = useJobSearchEvents();
  const [state, setState] = useState<'idle' | 'saving' | 'error' | 'dismissed'>('idle');
  const [linked, setLinked] = useState<{ id: Id<'jobApplications'>; company: string } | null>(null);

  if (!resultId || !jobs || state === 'dismissed') return null;
  const open = jobs.filter((job) => isOpen(job.status)).sort((a, b) => b.updatedAt - a.updatedAt);
  if (open.length === 0 && !linked) return null;

  async function handleLink(job: { _id: Id<'jobApplications'>; company: string }) {
    setState('saving');
    try {
      await link({ feature, resultId: resultId!, jobApplicationId: job._id });
      setLinked({ id: job._id, company: job.company });
      setState('idle');
      track('tool_run_linked_to_application', { feature, source: 'prompt' }, { persist: false });
    } catch {
      setState('error');
    }
  }

  if (linked) {
    return (
      <div
        role="status"
        className={cn(
          'mt-6 flex flex-wrap items-center gap-2 rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-foreground',
          className,
        )}
      >
        <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
        <span>{t('linked', { company: linked.company })}</span>
        <Link
          href={`/applications?job=${linked.id}`}
          className="inline-flex min-h-11 items-center font-bold text-accent-link sm:min-h-0"
        >
          {t('open')}
        </Link>
      </div>
    );
  }

  const [suggested, ...others] = open;
  return (
    <section
      aria-labelledby="link-run-title"
      className={cn(
        'mt-6 flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 sm:flex-row sm:items-center',
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <p id="link-run-title" className="text-sm font-bold text-foreground">
          {t('question', { company: suggested.company })}
        </p>
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
        {state === 'error' && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {t('error')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={quiet ? 'outline' : 'default'}
          size="sm"
          disabled={state === 'saving'}
          onClick={() => void handleLink(suggested)}
        >
          {t('yes')}
        </Button>
        {others.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" disabled={state === 'saving'} className="gap-1">
                {t('other')}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {others.slice(0, 10).map((job) => (
                <DropdownMenuItem key={job._id} onSelect={() => void handleLink(job)} className="min-h-11 sm:min-h-0">
                  <span className="min-w-0">
                    <span className="block font-bold">{job.company}</span>
                    <span className="block text-xs text-muted-foreground">{job.role}</span>
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={() => setState('dismissed')}>
          {t('no')}
        </Button>
      </div>
    </section>
  );
}
