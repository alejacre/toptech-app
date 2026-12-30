'use client';

import { Suspense } from 'react';
import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { api } from '../../../../../convex/_generated/api';
import { AuthGate } from '@/components/auth/auth-gate';
import { ApplicationsTracker } from '@/components/applications/applications-tracker';
import { toApplicationFilter } from '@/components/applications/application-list';
import { ApplicationsBreakdown } from '@/components/applications/applications-breakdown';
import { Link, useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/shared/spinner';

const VIEWS = ['list', 'breakdown'] as const;

function ApplicationsContent() {
  const t = useTranslations('applications');
  const jobs = useQuery(api.jobApplications.getMyJobsWithPrep);
  const searchParams = useSearchParams();
  const { replace } = useRouter();
  const view = searchParams.get('view') === 'breakdown' ? 'breakdown' : 'list';
  const status = toApplicationFilter(searchParams.get('status'));

  /** The tracker's state as its URL: the status filter stays while the form or an application opens. */
  function open(what: { job?: string; new?: '1' }, filter = status): void {
    const query = new URLSearchParams({ ...what, ...(filter !== 'all' && { status: filter }) }).toString();
    replace(query ? `/applications?${query}` : '/applications', { scroll: false });
  }

  const switcher = (
    <nav aria-label={t('views.label')} className="inline-flex rounded-lg bg-muted p-1">
      {VIEWS.map((v) => (
        <Link
          key={v}
          href={v === 'list' ? '/applications' : '/applications?view=breakdown'}
          aria-current={view === v ? 'page' : undefined}
          className={cn(
            'flex min-h-9 items-center rounded-md px-3 text-sm',
            view === v ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t(`views.${v}`)}
        </Link>
      ))}
    </nav>
  );
  if (view === 'breakdown') {
    return (
      <div className="space-y-6">
        {switcher}
        {jobs === undefined ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (
          <ApplicationsBreakdown jobs={jobs} />
        )}
      </div>
    );
  }
  return (
    // The URL is the tracker's state: deep links (journey strip, assistant, emails) open what they name.
    <ApplicationsTracker
      jobs={jobs}
      viewSwitcher={switcher}
      filter={status}
      onFilterChange={(next) => open({}, next)}
      formOpen={searchParams.get('new') === '1'}
      onFormOpenChange={(formOpen) => open(formOpen ? { new: '1' } : {})}
      openJobId={searchParams.get('job')}
      onOpenJob={(id) => open(id ? { job: id } : {})}
    />
  );
}

/** The application tracker as its own page, reachable from the sidebar and mobile nav. */
export default function ApplicationsPage() {
  const t = useTranslations('applications');
  return (
    <div className="container mx-auto max-w-5xl px-4 py-6 md:py-10">
      <h1 className="mb-4 font-display text-2xl font-extrabold text-foreground md:text-3xl">{t('title')}</h1>
      <AuthGate>
        <Suspense
          fallback={
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          }
        >
          <ApplicationsContent />
        </Suspense>
      </AuthGate>
    </div>
  );
}
