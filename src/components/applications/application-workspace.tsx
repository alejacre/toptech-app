'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  DollarSign,
  FileText,
  Flame,
  Mail,
  Mic,
  Pencil,
  Send,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { JobFitSection } from '@/components/applications/job-fit-section';
import { STATUS_BADGE_COLORS } from '@/lib/types/job-tracker';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { cn } from '@/lib/utils';

type Workspace = NonNullable<typeof api.applicationWorkspace.get._returnType>;
type Step = Workspace['steps'][number];

const ICONS: Record<Step['id'], LucideIcon> = {
  cvRoast: Flame,
  cvFixes: Pencil,
  tailoredCv: FileText,
  coverLetter: Mail,
  salary: DollarSign,
  mockInterview: Mic,
  followUp: Send,
};

function FollowUpAction({ step, job }: { step: Step; job: Workspace['job'] }) {
  const t = useTranslations('jobSearch.workspace');
  const format = useFormatter();
  const updateStatus = useMutation(api.jobApplications.updateStatus);
  const markFollowedUp = useMutation(api.applicationWorkspace.markFollowedUp);
  const track = useJobSearchEvents();
  const id = job.id as Id<'jobApplications'>;
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(action: () => Promise<unknown>, onSaved?: () => void) {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await action();
      onSaved?.();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const error = failed && (
    <p role="alert" className="text-xs text-destructive">
      {t('saveError')}
    </p>
  );

  if (step.followUp === 'markApplied') {
    return (
      <>
        <Button
          type="button"
          variant={step.state === 'next' ? 'default' : 'outline'}
          size={step.state === 'next' ? 'default' : 'sm'}
          disabled={saving}
          onClick={() =>
            void save(
              () => updateStatus({ id, status: 'applied' }),
              () =>
                track(
                  'application_status_changed',
                  { from: job.status, to: 'applied', source: 'workspace' },
                  { persist: false },
                ),
            )
          }
        >
          {t('markApplied')}
        </Button>
        {error}
      </>
    );
  }
  if (step.followUp === 'wait' && step.dueAt) {
    return (
      <p className="text-xs text-muted-foreground">
        {t('followUpOn', { date: format.dateTime(step.dueAt, { dateStyle: 'medium' }) })}
      </p>
    );
  }
  if (step.followUp === 'due') {
    return (
      <>
        <Button
          type="button"
          variant={step.state === 'next' ? 'default' : 'outline'}
          size={step.state === 'next' ? 'default' : 'sm'}
          disabled={saving}
          onClick={() => void save(() => markFollowedUp({ id }))}
        >
          {t('followedUp')}
        </Button>
        {error}
      </>
    );
  }
  return null;
}

function StepRow({ step, job }: { step: Step; job: Workspace['job'] }) {
  const t = useTranslations('jobSearch.workspace');
  const track = useJobSearchEvents();
  const Icon = ICONS[step.id];
  const isNext = step.state === 'next';
  const done = step.state === 'done';
  const values = { company: job.company, role: job.role };

  return (
    <li aria-current={isNext ? 'step' : undefined} className={cn('flex gap-3 p-4 sm:gap-4', isNext && 'bg-accent/5')}>
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center',
          done ? 'text-success' : isNext ? 'text-accent-link' : 'text-muted-foreground',
        )}
      >
        {done ? <Check className="size-5" aria-hidden="true" /> : <Icon className="size-5" aria-hidden="true" />}
      </span>
      <div
        className={cn('min-w-0 flex-1', !isNext && 'sm:flex sm:min-h-9 sm:items-center sm:justify-between sm:gap-4')}
      >
        <h3 className={cn('pt-1.5 text-sm font-bold sm:pt-0', isNext && 'sm:pt-2 sm:text-base')}>
          {t(`steps.${step.id}.title`, values)}
          {done && <span className="sr-only">, {t('states.done')}</span>}
        </h3>
        {isNext && <p className="mt-1 text-sm text-muted-foreground">{t(`steps.${step.id}.body`, values)}</p>}
        <div
          className={cn(
            'mt-3 flex flex-col gap-2 empty:hidden sm:flex-row sm:flex-wrap sm:items-center',
            !isNext && 'sm:mt-0 sm:shrink-0 sm:flex-row-reverse',
          )}
        >
          {step.id === 'followUp' ? (
            <FollowUpAction step={step} job={job} />
          ) : (
            <Button asChild variant={isNext ? 'default' : 'outline'} size={isNext ? 'default' : 'sm'} className="gap-2">
              <Link
                href={step.href}
                onClick={() => track('next_action_clicked', { kind: step.id, source: 'workspace' })}
              >
                {t(done ? 'redo' : `steps.${step.id}.cta`)}
                {isNext && <ArrowRight aria-hidden="true" />}
              </Link>
            </Button>
          )}
          {done && step.resultHref && (
            <Link
              href={step.resultHref}
              className="inline-flex min-h-11 items-center text-sm font-bold text-accent-link sm:min-h-0"
            >
              {t('viewResult')}
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}

function WorkspaceView({ workspace }: { workspace: Workspace }) {
  const t = useTranslations('jobSearch.workspace');
  const tStatus = useTranslations('tools.jobTracker.status');
  const { job, steps } = workspace;
  const percent = Math.round((workspace.done / steps.length) * 100);

  return (
    <div className="space-y-5">
      <Link
        href="/applications"
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t('back')}
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl font-extrabold text-foreground">{job.company}</h1>
          <span className={cn('rounded-lg px-2 py-0.5 text-xs font-bold', STATUS_BADGE_COLORS[job.status])}>
            {tStatus(job.status)}
          </span>
        </div>
        <p className="text-muted-foreground">{job.role}</p>
        <div className="pt-1">
          <div className="mb-1 flex justify-between text-xs text-muted-foreground">
            <span>{t('progress', { done: workspace.done, total: steps.length })}</span>
            <Link href={`/applications?job=${job.id}`} className="font-bold text-accent-link">
              {t('details')}
            </Link>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label={t('progressLabel')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
        {!job.hasJobDescription && (
          <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-foreground">{t('noDescription')}</p>
        )}
      </header>
      {/* Without a description the note above already says what is missing. */}
      {job.hasJobDescription && (
        <JobFitSection jobId={job.id as Id<'jobApplications'>} hasJobDescription variant="card" />
      )}
      <ol className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {steps.map((step) => (
          <StepRow key={step.id} step={step} job={job} />
        ))}
      </ol>
    </div>
  );
}

/** An application's own page: every tool for one application, in order, with the next one highlighted. */
export function ApplicationWorkspace({ id }: { id: string }) {
  const t = useTranslations('jobSearch.workspace');
  const workspace = useQuery(api.applicationWorkspace.get, { id });
  if (workspace === undefined) {
    return <div className="h-96 animate-pulse rounded-lg bg-muted" aria-hidden="true" />;
  }
  if (workspace === null) {
    return (
      <div className="rounded-lg border border-border bg-card p-8 text-center">
        <p className="text-muted-foreground">{t('notFound')}</p>
        <Link href="/applications" className="mt-3 inline-flex min-h-11 items-center font-bold text-accent-link">
          {t('back')}
        </Link>
      </div>
    );
  }
  return <WorkspaceView workspace={workspace} />;
}
