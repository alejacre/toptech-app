'use client';

import { useState } from 'react';
import { useMutation } from 'convex/react';
import { useFormatter, useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Doc } from '../../../convex/_generated/dataModel';
import { DAY_MS } from '../../../convex/lib/time';
import {
  JOB_APPLICATION_CHANNELS,
  type ClearableJobApplicationField,
} from '../../../convex/lib/jobApplicationValidation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { normalizeJobStatus, TERMINAL_STATUSES, type JobStatus } from '@/lib/types/job-tracker';
import { fromDateInput, toDateInput } from './application-progress-section';

type Job = Doc<'jobApplications'>;

interface Form {
  channel: string;
  referredBy: string;
  contactName: string;
  contactRole: string;
  contactLinkedinUrl: string;
  lastInteractionAt: string;
  nextAction: string;
  nextActionDueAt: string;
  closeReason: string;
  closedBy: string;
}

function formFrom(job: Job): Form {
  return {
    channel: job.channel ?? '',
    referredBy: job.referredBy ?? '',
    contactName: job.contact?.name ?? '',
    contactRole: job.contact?.role ?? '',
    contactLinkedinUrl: job.contact?.linkedinUrl ?? '',
    lastInteractionAt: job.lastInteractionAt ? toDateInput(job.lastInteractionAt) : '',
    nextAction: job.nextAction ?? '',
    nextActionDueAt: job.nextActionDueAt ? toDateInput(job.nextActionDueAt) : '',
    closeReason: job.closeReason ?? '',
    closedBy: job.closedBy ?? '',
  };
}

/**
 * The `update` args for what the form changed: changed fields are set, the
 * ones emptied go to `clear`, untouched ones are left out. Exported for tests.
 */
function trackingPatch(before: Form, after: Form) {
  const patch: Record<string, unknown> = {};
  const clear: ClearableJobApplicationField[] = [];
  const text = (key: 'channel' | 'referredBy' | 'nextAction' | 'closeReason' | 'closedBy') => {
    const value = after[key].trim();
    if (value === before[key].trim()) return;
    if (value) patch[key] = value;
    else clear.push(key);
  };
  const date = (key: 'lastInteractionAt' | 'nextActionDueAt') => {
    if (after[key] === before[key]) return;
    const ts = fromDateInput(after[key]);
    if (ts === null) clear.push(key);
    else patch[key] = ts;
  };
  text('channel');
  text('referredBy');
  date('lastInteractionAt');
  text('nextAction');
  date('nextActionDueAt');
  text('closeReason');
  text('closedBy');
  const contact = {
    name: after.contactName.trim(),
    role: after.contactRole.trim(),
    linkedinUrl: after.contactLinkedinUrl.trim(),
  };
  const contactChanged =
    contact.name !== before.contactName.trim() ||
    contact.role !== before.contactRole.trim() ||
    contact.linkedinUrl !== before.contactLinkedinUrl.trim();
  if (contactChanged) {
    if (contact.name || contact.role || contact.linkedinUrl) patch.contact = contact;
    else clear.push('contact');
  }
  return { ...patch, ...(clear.length > 0 ? { clear } : {}) };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Live-tracker fields of one application: how it was sent, who referred the
 * user, the contact, the last interaction, the next action and, once closed,
 * why and by whom. Edits go through the ownership-checked `update` mutation.
 */
export function ApplicationTrackingSection({ job }: { job: Job }) {
  const t = useTranslations('tools.jobTracker.tracking');
  const format = useFormatter();
  const update = useMutation(api.jobApplications.update);
  const [form, setForm] = useState<Form | null>(null);
  // Values when the form opened: only what the user changed since then is saved,
  // so an edit made meanwhile elsewhere (Claude, another tab) is not overwritten.
  const [baseline, setBaseline] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [now] = useState(() => Date.now());
  const closed = TERMINAL_STATUSES.has(normalizeJobStatus(job.status as JobStatus));

  async function save() {
    if (!form || !baseline) return;
    const patch = trackingPatch(baseline, form);
    setError(false);
    setSaving(true);
    try {
      if (Object.keys(patch).length > 0) await update({ id: job._id, ...patch });
      setForm(null);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  const field = (key: keyof Form, props: React.ComponentProps<typeof Input> = {}) =>
    form && (
      <div>
        <label htmlFor={`tracking-${key}`} className="mb-1 block text-xs text-muted-foreground">
          {t(key)}
        </label>
        <Input
          id={`tracking-${key}`}
          value={form[key]}
          onChange={(event) => setForm((f) => f && { ...f, [key]: event.target.value })}
          className="h-11"
          {...props}
        />
      </div>
    );

  const contactLabel = [job.contact?.name, job.contact?.role].filter(Boolean).join(', ');
  const hasAny =
    job.channel ||
    job.referredBy ||
    job.contact ||
    job.lastInteractionAt ||
    job.nextAction ||
    job.nextActionDueAt ||
    job.closeReason ||
    job.closedBy;
  const overdue = job.nextActionDueAt !== undefined && job.nextActionDueAt < new Date(now).setHours(0, 0, 0, 0);

  return (
    <div className="space-y-3 border-b border-border p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-foreground">{t('title')}</h3>
        {!form && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const initial = formFrom(job);
              setBaseline(initial);
              setForm(initial);
            }}
          >
            {t('edit')}
          </Button>
        )}
      </div>

      {form ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tracking-channel" className="mb-1 block text-xs text-muted-foreground">
                {t('channel')}
              </label>
              <NativeSelect
                id="tracking-channel"
                value={form.channel}
                onChange={(event) => setForm((f) => f && { ...f, channel: event.target.value })}
                className="h-11"
              >
                <option value="">{t('none')}</option>
                {JOB_APPLICATION_CHANNELS.map((channel) => (
                  <option key={channel} value={channel}>
                    {t(`channels.${channel}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {field('referredBy', { maxLength: 160 })}
            {field('contactName', { maxLength: 120 })}
            {field('contactRole', { maxLength: 160 })}
            {field('contactLinkedinUrl', { type: 'url', placeholder: 'https://www.linkedin.com/in/…' })}
            {field('lastInteractionAt', { type: 'date' })}
            {field('nextAction', { maxLength: 500 })}
            {field('nextActionDueAt', { type: 'date' })}
            {closed && field('closeReason', { maxLength: 1000 })}
            {closed && (
              <div>
                <label htmlFor="tracking-closedBy" className="mb-1 block text-xs text-muted-foreground">
                  {t('closedByLabel')}
                </label>
                <NativeSelect
                  id="tracking-closedBy"
                  value={form.closedBy}
                  onChange={(event) => setForm((f) => f && { ...f, closedBy: event.target.value })}
                  className="h-11"
                >
                  <option value="">{t('none')}</option>
                  <option value="me">{t('closedBy.me')}</option>
                  <option value="company">{t('closedBy.company')}</option>
                </NativeSelect>
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setForm(null)}>
              {t('cancel')}
            </Button>
            <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>
              {t('save')}
            </Button>
          </div>
        </div>
      ) : hasAny ? (
        <dl className="space-y-2">
          {job.channel && <Row label={t('channel')}>{t(`channels.${job.channel}`)}</Row>}
          {job.referredBy && <Row label={t('referredBy')}>{job.referredBy}</Row>}
          {job.contact && (
            <Row label={t('contact')}>
              <span className="flex flex-wrap items-center gap-2">
                {contactLabel && <span>{contactLabel}</span>}
                {job.contact.linkedinUrl && /^https?:\/\//.test(job.contact.linkedinUrl) && (
                  <a
                    href={job.contact.linkedinUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-accent-link hover:underline"
                  >
                    <ExternalLink className="size-3" aria-hidden="true" />
                    {t('linkedin')}
                  </a>
                )}
              </span>
            </Row>
          )}
          {job.lastInteractionAt && (
            <Row label={t('lastInteractionAt')}>
              {t('daysAgo', { count: Math.max(0, Math.floor((now - job.lastInteractionAt) / DAY_MS)) })}
            </Row>
          )}
          {(job.nextAction || job.nextActionDueAt) && (
            <Row label={t('nextAction')}>
              {job.nextAction && <span className="block">{job.nextAction}</span>}
              {job.nextActionDueAt && (
                <span className={cn('block text-xs', overdue ? 'text-destructive' : 'text-muted-foreground')}>
                  {overdue
                    ? t('overdue')
                    : t('dueOn', { date: format.dateTime(job.nextActionDueAt, { dateStyle: 'medium' }) })}
                </span>
              )}
            </Row>
          )}
          {(job.closeReason || job.closedBy) && (
            <Row label={t('closeReason')}>
              {job.closedBy && <span className="block font-bold">{t(`closedBy.${job.closedBy}`)}</span>}
              {job.closeReason && <span className="block">{job.closeReason}</span>}
            </Row>
          )}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('error')}
        </p>
      )}
    </div>
  );
}
