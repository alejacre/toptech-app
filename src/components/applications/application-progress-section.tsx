'use client';

import { useState } from 'react';
import { useMutation } from 'convex/react';
import { useFormatter, useTranslations } from 'next-intl';
import { CalendarPlus, X } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Doc } from '../../../convex/_generated/dataModel';
import { showsSent } from '../../../convex/lib/jobApplicationStatus';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { normalizeJobStatus, type JobStatus } from '@/lib/types/job-tracker';
import { cn } from '@/lib/utils';

type Job = Doc<'jobApplications'>;

const OUTCOMES = ['pending', 'accepted', 'declined'] as const;

/** `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm` in local time for date inputs. */
export function toDateInput(ts: number, withTime = false): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return withTime ? `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}

export function fromDateInput(value: string): number | null {
  if (!value) return null;
  const ts = new Date(value).getTime();
  return Number.isFinite(ts) ? ts : null;
}

/**
 * Dates and outcome of an application: when it was sent, every interview
 * (the next one drives the 48 h reminder), the offer outcome, and the status
 * history. Writes go through ownership-checked mutations.
 */
export function ApplicationProgressSection({ job }: { job: Job }) {
  const t = useTranslations('tools.jobTracker.progress');
  const tStatus = useTranslations('tools.jobTracker.status');
  const format = useFormatter();
  const updateStatus = useMutation(api.jobApplications.updateStatus);
  const setInterviewDates = useMutation(api.jobApplications.setInterviewDates);
  const [newInterview, setNewInterview] = useState('');
  const [today] = useState(() => toDateInput(Date.now()));
  const [error, setError] = useState(false);
  const status = normalizeJobStatus(job.status as JobStatus);
  const interviews = job.interviewDates ?? (job.interviewAt ? [job.interviewAt] : []);

  async function run(action: () => Promise<unknown>) {
    setError(false);
    try {
      await action();
    } catch {
      setError(true);
    }
  }

  return (
    <div className="space-y-4 border-b border-border p-5">
      {showsSent(status) && (
        <div>
          <label htmlFor="applied-at" className="mb-1.5 block text-sm font-bold text-foreground">
            {t('appliedAt')}
          </label>
          <Input
            id="applied-at"
            type="date"
            value={job.appliedAt ? toDateInput(job.appliedAt) : ''}
            max={today}
            onChange={(event) => {
              const appliedAt = fromDateInput(event.target.value);
              if (appliedAt !== null) void run(() => updateStatus({ id: job._id, status, appliedAt }));
            }}
            className="h-11 w-full sm:w-56"
          />
        </div>
      )}

      <div>
        <div className="mb-1.5 flex items-center gap-2">
          <h3 className="text-sm font-bold text-foreground">{t('interviews')}</h3>
          <InfoTip text={t('interviewHint')} />
        </div>
        {interviews.length > 0 && (
          <ul className="mb-2 divide-y divide-border">
            {interviews.map((date) => (
              <li key={date} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span>{format.dateTime(date, { dateStyle: 'full', timeStyle: 'short' })}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('removeInterview')}
                  onClick={() =>
                    void run(() => setInterviewDates({ id: job._id, dates: interviews.filter((d) => d !== date) }))
                  }
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            type="datetime-local"
            aria-label={t('newInterview')}
            value={newInterview}
            onChange={(event) => setNewInterview(event.target.value)}
            className="h-11 sm:w-64"
          />
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-2 sm:min-h-9"
            disabled={fromDateInput(newInterview) === null}
            onClick={() => {
              const date = fromDateInput(newInterview);
              if (date === null) return;
              void run(async () => {
                await setInterviewDates({ id: job._id, dates: [...interviews, date] });
                setNewInterview('');
              });
            }}
          >
            <CalendarPlus aria-hidden="true" />
            {t('addInterview')}
          </Button>
        </div>
      </div>

      {status === 'offer' && (
        <div>
          <h3 className="mb-1.5 text-sm font-bold text-foreground">{t('outcome')}</h3>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('outcome')}>
            {OUTCOMES.map((outcome) => (
              <Button
                key={outcome}
                type="button"
                role="radio"
                aria-checked={job.offerOutcome === outcome}
                variant="outline"
                size="sm"
                className={cn(job.offerOutcome === outcome && 'border-accent bg-accent/10 text-accent-link')}
                onClick={() => void run(() => updateStatus({ id: job._id, status, offerOutcome: outcome }))}
              >
                {t(`outcomes.${outcome}`)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {(job.statusHistory?.length ?? 0) > 0 && (
        <div>
          <h3 className="mb-1.5 text-sm font-bold text-foreground">{t('history')}</h3>
          <ol className="space-y-1">
            {[...(job.statusHistory ?? [])].reverse().map((entry) => (
              <li key={`${entry.status}-${entry.at}`} className="flex gap-3 text-sm text-foreground">
                <span className="w-32 shrink-0">{tStatus(normalizeJobStatus(entry.status as JobStatus))}</span>
                <span className="text-muted-foreground">{format.dateTime(entry.at, { dateStyle: 'medium' })}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('error')}
        </p>
      )}
    </div>
  );
}
