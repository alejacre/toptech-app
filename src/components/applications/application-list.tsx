'use client';

import { useState } from 'react';
import { m } from 'framer-motion';
import { useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ChevronRight, MoreHorizontal, Trash2 } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getAvatarColor, getCompanyLogo } from '@/components/shared/company-logo';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar } from '@/components/shared/filter-bar';
import { getStaggerProps } from '@/lib/constants/animations';
import {
  JOB_STATUSES,
  PIPELINE_STATUSES,
  STATUS_BADGE_COLORS,
  normalizeJobStatus,
  type JobStatus,
} from '@/lib/types/job-tracker';
import { cn } from '@/lib/utils';
import { CandidaturaDetailSheet } from './candidatura-detail-sheet';

/** What a row of the list shows of an application. */
export interface ApplicationRow {
  _id: Id<'jobApplications'>;
  company: string;
  role: string;
  status: JobStatus;
  referral?: boolean;
  location?: string;
}

/** The status filter of the list, `?status=` in the URL of /applications. */
export type ApplicationFilter = 'all' | 'active' | JobStatus;

const TABS: ApplicationFilter[] = ['all', 'active', ...JOB_STATUSES];

/** Reads the filter from the URL; an unknown value shows everything. */
export function toApplicationFilter(value: string | null): ApplicationFilter {
  return TABS.find((tab) => tab === value) ?? 'all';
}

// Phones show these without opening the filter sheet: the work in progress,
// the interviews to prepare, and everything.
const QUICK_TABS: ApplicationFilter[] = ['active', 'interviewing', 'all'];

function matchesTab(job: ApplicationRow, tab: ApplicationFilter): boolean {
  if (tab === 'all') return true;
  const status = normalizeJobStatus(job.status);
  return tab === 'active' ? PIPELINE_STATUSES.includes(status) : status === tab;
}

/** The user's applications, filtered by status, each opening its detail; delete sits behind a row menu. */
export function ApplicationList({
  jobs,
  filter,
  onFilterChange,
  openJobId,
  onOpenJob,
}: {
  jobs: ApplicationRow[];
  filter: ApplicationFilter;
  onFilterChange: (filter: ApplicationFilter) => void;
  /** Application whose detail is open; only ids in `jobs` open anything. */
  openJobId: string | null;
  onOpenJob: (id: Id<'jobApplications'> | null) => void;
}) {
  const tJob = useTranslations('tools.jobTracker');
  const [confirmDeleteId, setConfirmDeleteId] = useState<Id<'jobApplications'> | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const removeJob = useMutation(api.jobApplications.remove);
  const reportError = useErrorReporter();

  const filteredJobs = jobs.filter((job) => matchesTab(job, filter));
  // A stale or malformed deep link (`?job=`) opens nothing instead of failing validation.
  const shownJobId = jobs.find((job) => job._id === openJobId)?._id ?? null;

  async function handleDelete(): Promise<void> {
    if (!confirmDeleteId) return;
    setDeleteFailed(false);
    try {
      await removeJob({ id: confirmDeleteId });
    } catch (err) {
      setDeleteFailed(true);
      reportError({ feature: 'jobTracker', errorType: 'api_error', error: err, phase: 'job_delete' });
    }
    setConfirmDeleteId(null);
  }

  return (
    <>
      <ConfirmDialog
        open={confirmDeleteId !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteId(null);
        }}
        title={tJob('deleteJob')}
        description={tJob('confirmDelete')}
        onConfirm={() => void handleDelete()}
      />

      <CandidaturaDetailSheet
        jobId={shownJobId}
        open={shownJobId !== null}
        onOpenChange={(open) => {
          if (!open) onOpenJob(null);
        }}
      />

      {jobs.length > 0 && (
        <FilterBar
          items={TABS.map((tab) => ({
            id: tab,
            label: tJob(`tabs.${tab}`),
            count: jobs.filter((job) => matchesTab(job, tab)).length,
          }))}
          activeId={filter}
          onChange={(id) => onFilterChange(id as ApplicationFilter)}
          quickIds={QUICK_TABS}
          sheetTitle={tJob('filterTitle')}
          size="sm"
          className="mb-3"
        />
      )}

      {deleteFailed && (
        <p role="alert" className="text-xs text-destructive mb-3">
          {tJob('deleteError')}
        </p>
      )}

      {filteredJobs.length === 0 ? (
        <div className="py-10 text-center">
          <p className="font-bold text-sm text-foreground mb-1">{tJob('empty.title')}</p>
          <p className="text-sm text-muted-foreground">{tJob('empty.desc')}</p>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg overflow-hidden divide-y divide-border">
          {filteredJobs.map((job, i) => {
            const status = normalizeJobStatus(job.status);
            const logo = getCompanyLogo(job.company);
            const initials = job.company.trim().slice(0, 2).toUpperCase();
            return (
              <m.div key={job._id} {...getStaggerProps(i)}>
                <div className="group flex items-center hover:bg-muted/40 transition-colors">
                  {/* A real link: it opens in a new tab and deep-links; a plain click opens the detail in place. */}
                  <Link
                    href={`/applications?job=${job._id}`}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
                        return;
                      event.preventDefault();
                      onOpenJob(job._id);
                    }}
                    className="flex items-center gap-3 px-4 py-3.5 flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {logo ? (
                      <div className="size-10 flex items-center justify-center flex-shrink-0">{logo}</div>
                    ) : (
                      <div
                        className={cn(
                          'size-10 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold',
                          getAvatarColor(job.company),
                        )}
                      >
                        {initials}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      {/* Phones stack the badges under the role so company and role keep their full width. */}
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-foreground truncate">{job.company}</p>
                          <p className="text-xs text-muted-foreground truncate">{job.role}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 sm:flex-shrink-0 sm:mt-0.5">
                          {job.referral && (
                            <span className="mr-1 text-xs text-muted-foreground">{tJob('badges.referral')}</span>
                          )}
                          <span
                            className={cn('text-2xs font-bold px-2 py-0.5 rounded-lg', STATUS_BADGE_COLORS[status])}
                          >
                            {tJob(`status.${status}`)}
                          </span>
                        </div>
                      </div>
                      {job.location && <p className="mt-0.5 truncate text-xs text-muted-foreground">{job.location}</p>}
                    </div>
                    <ChevronRight className="hidden size-4 text-muted-foreground group-hover:text-accent-link transition-colors flex-shrink-0 sm:block" />
                  </Link>
                  {/* Non-modal: a modal menu that opens the confirm dialog leaves the page inert. */}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={tJob('rowActions', { company: job.company, role: job.role })}
                        className="ml-1 mr-2 text-muted-foreground flex-shrink-0"
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => setConfirmDeleteId(job._id)}
                        className="gap-2 text-destructive focus:text-destructive"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        {tJob('deleteJob')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </m.div>
            );
          })}
        </div>
      )}
    </>
  );
}
