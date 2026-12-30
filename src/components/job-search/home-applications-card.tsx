'use client';

import { useTranslations } from 'next-intl';
import { Bell, ChevronRight, Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import type { JobSearchHome } from './weekly-plan-card';

export function SearchNumbers({ numbers }: { numbers: JobSearchHome['numbers'] }) {
  const t = useTranslations('jobSearch.numbers');
  return (
    <dl className="divide-y divide-border">
      {(['saved', 'applied', 'interviews', 'offers'] as const).map((key) => (
        <div key={key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <dt className="text-muted-foreground">{t(key)}</dt>
          <dd className="font-bold tabular-nums text-foreground">{numbers[key]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function FollowUpAlerts({ followUps }: { followUps: JobSearchHome['followUps'] }) {
  const t = useTranslations('jobSearch.followUp');
  if (followUps.length === 0) return null;
  return (
    <ul className="space-y-2">
      {followUps.map((item) => (
        <li key={item.id} className="flex items-start gap-3 text-sm text-foreground">
          <Bell className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            <span className="font-bold">{t('title')}</span> {t('body', { company: item.company, days: item.days })}{' '}
            <Link
              href={`/applications?job=${item.id}`}
              className="inline-flex min-h-11 items-center font-bold text-accent-link sm:min-h-0"
            >
              {t('cta')}
            </Link>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Candidaturas activas" on the home: the open count in one row that opens
 * /applications, plus each follow-up alert so it stays one tap from the message
 * to write.
 */
/** `jobSearch.getHome` returns at most this many follow-ups, so a full list may hide more. */
const HOME_FOLLOW_UP_LIMIT = 3;

export function HomeApplicationsSummary({ home }: { home: JobSearchHome }) {
  const t = useTranslations('jobSearch.applications');
  const followUps = home.followUps.length;

  return (
    <section aria-labelledby="home-applications-title" className="min-w-0 rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 p-2 pl-0">
        <Link
          href="/applications"
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 pl-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="home-applications-title" className="text-sm font-bold text-foreground">
                {t('summaryTitle')}
              </h2>
              {home.openCount > 0 && (
                <span className="text-xs font-bold tabular-nums text-muted-foreground">{home.openCount}</span>
              )}
            </div>
            {home.openCount === 0 && <p className="mt-0.5 text-xs text-muted-foreground">{t('emptyShort')}</p>}
          </div>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Link>
        <Button asChild variant="outline" size="sm" className="min-h-11 shrink-0 gap-1.5 sm:min-h-8">
          <Link href="/applications?new=1">
            <Plus aria-hidden="true" />
            {t('add')}
          </Link>
        </Button>
      </div>
      {followUps > 0 && (
        <div className="px-4 pb-4">
          <FollowUpAlerts followUps={home.followUps} />
          {followUps >= HOME_FOLLOW_UP_LIMIT && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t('followUpsPendingAtLeast', { count: HOME_FOLLOW_UP_LIMIT })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
