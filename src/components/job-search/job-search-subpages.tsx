'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Link } from '@/i18n/navigation';
import { isDailyOffersUiEnabled } from '@/lib/job-search/daily-offers-flag';
import { DailyOffersCard } from './daily-offers-card';
import { RemindersToggle } from './reminders-toggle';
import { WeeklyPlanCard } from './weekly-plan-card';

function BackToHome() {
  const t = useTranslations('jobSearch.home');
  return (
    <Link
      href="/job-search"
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent-link sm:min-h-8"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t('back')}
    </Link>
  );
}

function SubpageSkeleton() {
  return <div key="skeleton" className="h-64 animate-pulse rounded-lg bg-muted" aria-hidden="true" />;
}

/** /job-search/offers: every offer of the day with its actions; the home shows only the next one. */
export function DailyOffersPageContent() {
  const uiEnabled = isDailyOffersUiEnabled();
  const t = useTranslations('jobSearch.dailyOffers');
  const today = useQuery(api.dailyOffers.listToday, uiEnabled ? {} : 'skip');
  const loading = uiEnabled && today === undefined;

  return (
    <div className="space-y-4">
      <BackToHome />
      {loading ? (
        <SubpageSkeleton />
      ) : uiEnabled && today?.enabled ? (
        <DailyOffersCard uiEnabled variant="full" />
      ) : (
        <section>
          <h1 className="font-display text-lg font-extrabold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('unavailable')}</p>
        </section>
      )}
    </div>
  );
}

/** /job-search/plan: the full weekly plan (log, edit goals) and the reminder emails switch. */
export function WeeklyPlanPageContent() {
  const home = useQuery(api.jobSearch.getHome);

  return (
    <div className="space-y-4">
      <BackToHome />
      {home === undefined ? <SubpageSkeleton /> : home && <WeeklyPlanCard plan={home.plan} />}
      <RemindersToggle />
    </div>
  );
}
