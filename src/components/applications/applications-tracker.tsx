'use client';

import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import type { Id } from '../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/shared/spinner';
import { ApplicationList, type ApplicationFilter, type ApplicationRow } from './application-list';
import { NewApplicationForm } from './new-application-form';

/**
 * The application tracker: the "Añadir oferta" form above the list. What is
 * open (the form, an application's detail) is the caller's state, so a deep
 * link (`?new=1`, `?job=<id>`) opens it whenever it changes.
 */
export function ApplicationsTracker({
  jobs,
  viewSwitcher,
  filter,
  onFilterChange,
  formOpen,
  onFormOpenChange,
  openJobId,
  onOpenJob,
}: {
  /** undefined while loading. */
  jobs: ApplicationRow[] | undefined;
  /** The page's list/breakdown switch, on the same line as "Añadir oferta". */
  viewSwitcher?: React.ReactNode;
  filter: ApplicationFilter;
  onFilterChange: (filter: ApplicationFilter) => void;
  formOpen: boolean;
  onFormOpenChange: (open: boolean) => void;
  openJobId: string | null;
  /** Opens an application's detail (null closes it); a new application opens here too, closing the form. */
  onOpenJob: (id: Id<'jobApplications'> | null) => void;
}) {
  const t = useTranslations('dashboard.candidaturas');

  if (jobs === undefined) {
    return (
      <>
        {viewSwitcher}
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      </>
    );
  }

  return (
    <section id="candidaturas" className="scroll-mt-24">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        {viewSwitcher}
        <Button
          variant={formOpen ? 'outline' : 'default'}
          onClick={() => onFormOpenChange(!formOpen)}
          aria-expanded={formOpen}
          className="ml-auto min-h-11 gap-1.5 flex-shrink-0 sm:min-h-9"
          size="sm"
        >
          <Plus className="size-3.5" />
          {t('addOffer')}
        </Button>
      </div>

      {formOpen && <NewApplicationForm onCreated={onOpenJob} onCancel={() => onFormOpenChange(false)} />}

      <ApplicationList
        jobs={jobs}
        filter={filter}
        onFilterChange={onFilterChange}
        openJobId={openJobId}
        onOpenJob={onOpenJob}
      />
    </section>
  );
}
