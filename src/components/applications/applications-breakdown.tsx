'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { Doc } from '../../../convex/_generated/dataModel';
import { channelFunnel, type FunnelRow } from '../../../convex/lib/jobApplicationFunnel';
import { lastContactAt } from '../../../convex/lib/jobApplicationPending';
import { DAY_MS } from '../../../convex/lib/time';
import { Link, useRouter } from '@/i18n/navigation';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { STATUS_BADGE_COLORS, normalizeJobStatus, type JobStatus } from '@/lib/types/job-tracker';

type Job = Doc<'jobApplications'>;

/**
 * The live tracker's breakdown: the funnel per channel (sent, answers,
 * interviews, offers and the share that reached an interview), then every
 * application with its status, channel, referral, days without contact and
 * next action. Computed from the user's own applications already loaded.
 */
export function ApplicationsBreakdown({ jobs }: { jobs: Job[] }) {
  const t = useTranslations('tools.jobTracker.breakdown');
  const tTracking = useTranslations('tools.jobTracker.tracking');
  const tJob = useTranslations('tools.jobTracker');
  const format = useFormatter();
  const { push } = useRouter();
  const [now] = useState(() => Date.now());
  const { rows, total } = channelFunnel(jobs);

  const channelLabel = (channel: FunnelRow['channel'] | 'all') =>
    channel === 'all'
      ? t('funnel.total')
      : channel === 'none'
        ? t('funnel.noChannel')
        : tTracking(`channels.${channel}`);

  const funnelRow = (row: FunnelRow<FunnelRow['channel'] | 'all'>) => (
    <TableRow key={row.channel} className={cn(row.channel === 'all' && 'font-bold')}>
      <TableCell>{channelLabel(row.channel)}</TableCell>
      <TableCell className="text-right tabular-nums">{row.sent}</TableCell>
      <TableCell className="text-right tabular-nums">{row.responded}</TableCell>
      <TableCell className="text-right tabular-nums">{row.interviewed}</TableCell>
      <TableCell className="text-right tabular-nums">{row.offers}</TableCell>
      <TableCell className="text-right tabular-nums">{row.advanceRate} %</TableCell>
    </TableRow>
  );

  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const items = jobs.map((job) => {
    const status = normalizeJobStatus(job.status as JobStatus);
    const touched = lastContactAt(job);
    const channel = job.channel ?? (job.referral ? 'referral' : undefined);
    const overdue = job.nextActionDueAt !== undefined && job.nextActionDueAt < startOfToday;
    return {
      job,
      href: `/applications?job=${job._id}`,
      hasChannel: channel !== undefined,
      touched: touched !== undefined,
      statusBadge: (
        <span className={cn('shrink-0 rounded-lg px-2 py-0.5 text-2xs font-bold', STATUS_BADGE_COLORS[status])}>
          {tJob(`status.${status}`)}
        </span>
      ),
      channel: channel ? tTracking(`channels.${channel}`) : t('noData'),
      referral: job.referral || job.channel === 'referral' ? t('yes') : t('no'),
      since:
        touched === undefined ? t('noData') : t('days', { count: Math.max(0, Math.floor((now - touched) / DAY_MS)) }),
      nextAction:
        job.nextAction || job.nextActionDueAt ? (
          <>
            {job.nextAction && <span className="block">{job.nextAction}</span>}
            {job.nextActionDueAt && (
              <span className={cn('block text-xs', overdue ? 'text-destructive' : 'text-muted-foreground')}>
                {overdue
                  ? tTracking('overdue')
                  : tTracking('dueOn', { date: format.dateTime(job.nextActionDueAt, { dateStyle: 'medium' }) })}
              </span>
            )}
          </>
        ) : (
          t('noData')
        ),
    };
  });

  return (
    <div className="space-y-8">
      <section aria-labelledby="breakdown-funnel">
        <h2 id="breakdown-funnel" className="mb-3 font-display text-lg font-bold text-foreground">
          {t('funnel.title')}
        </h2>
        {total.sent === 0 ? (
          <p className="text-sm text-muted-foreground">{t('funnel.empty')}</p>
        ) : (
          <>
            <ul className="divide-y divide-border border-y border-border sm:hidden">
              {[...rows, total].map((row) => (
                <li key={row.channel} className={cn('py-3 text-sm', row.channel === 'all' && 'font-bold')}>
                  <p className="flex justify-between gap-2">
                    <span>{channelLabel(row.channel)}</span>
                    <span className="tabular-nums">{t('funnel.mobileRate', { rate: row.advanceRate })}</span>
                  </p>
                  <p className="flex flex-wrap gap-x-4 text-xs font-normal text-muted-foreground">
                    <span>{t('funnel.sentCount', { count: row.sent })}</span>
                    <span>{t('funnel.respondedCount', { count: row.responded })}</span>
                    <span>{t('funnel.interviewedCount', { count: row.interviewed })}</span>
                    <span>{t('funnel.offersCount', { count: row.offers })}</span>
                  </p>
                </li>
              ))}
            </ul>
            <Table aria-labelledby="breakdown-funnel" className="hidden sm:table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('funnel.channel')}</TableHead>
                  <TableHead className="text-right">{t('funnel.sent')}</TableHead>
                  <TableHead className="text-right">{t('funnel.responded')}</TableHead>
                  <TableHead className="text-right">{t('funnel.interviewed')}</TableHead>
                  <TableHead className="text-right">{t('funnel.offers')}</TableHead>
                  <TableHead className="text-right">{t('funnel.advanceRate')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(funnelRow)}
                {funnelRow(total)}
              </TableBody>
            </Table>
          </>
        )}
      </section>

      <section aria-labelledby="breakdown-list">
        <h2 id="breakdown-list" className="mb-3 font-display text-lg font-bold text-foreground">
          {t('list.title')}
        </h2>
        <ul className="divide-y divide-border border-y border-border sm:hidden">
          {items.map((item) => (
            <li key={item.job._id} className="relative py-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                {/* The link covers the whole row. */}
                <Link href={item.href} className="min-w-0 after:absolute after:inset-0 hover:text-accent-link">
                  <span className="block font-bold">{item.job.company}</span>
                  <span className="block text-xs text-muted-foreground">{item.job.role}</span>
                </Link>
                <span className="flex shrink-0 items-center gap-1">
                  {item.statusBadge}
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                {item.hasChannel && <span>{item.channel}</span>}
                {item.touched && <span>{`${t('list.sinceContact')}: ${item.since}`}</span>}
              </p>
              {(item.job.nextAction || item.job.nextActionDueAt) && <div className="mt-1">{item.nextAction}</div>}
            </li>
          ))}
        </ul>
        <Table aria-labelledby="breakdown-list" className="hidden sm:table">
          <TableHeader>
            <TableRow>
              <TableHead>{t('list.application')}</TableHead>
              <TableHead>{t('list.status')}</TableHead>
              <TableHead>{t('list.channel')}</TableHead>
              <TableHead>{t('list.referral')}</TableHead>
              <TableHead>{t('list.sinceContact')}</TableHead>
              <TableHead>{t('list.nextAction')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow
                key={item.job._id}
                className="cursor-pointer"
                onClick={(event) => {
                  // The link handles its own clicks (new tab, keyboard); the rest of the row follows it.
                  if (!(event.target as HTMLElement).closest('a')) push(item.href);
                }}
              >
                <TableCell>
                  <Link href={item.href} className="block hover:text-accent-link">
                    <span className="block font-bold">{item.job.company}</span>
                    <span className="block text-xs text-muted-foreground">{item.job.role}</span>
                  </Link>
                </TableCell>
                <TableCell>{item.statusBadge}</TableCell>
                <TableCell>{item.channel}</TableCell>
                <TableCell>{item.referral}</TableCell>
                <TableCell className="tabular-nums">{item.since}</TableCell>
                <TableCell>
                  <span className="flex items-center justify-between gap-2">
                    <span>{item.nextAction}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  );
}
