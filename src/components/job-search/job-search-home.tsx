'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { TOUR_ANCHOR } from '@/components/shell/tour/tour-steps';
import { StudentOrganizationInvitations } from '@/components/b2b/student-organization-invitations';
import { MilestoneProgressPanel } from '@/components/dashboard/milestone-progress-panel';
import { Link } from '@/i18n/navigation';
import { NextActionCard } from './next-action-card';
import { WeeklyPlanSummary } from './weekly-plan-card';
import { HomeApplicationsSummary } from './home-applications-card';
import { DailyOffersCard } from './daily-offers-card';
import { McpAnnouncementCard } from './mcp-announcement-card';
import { RemindersNotice } from './reminders-toggle';
import { isDailyOffersUiEnabled } from '@/lib/job-search/daily-offers-flag';

/**
 * The home's one loading state, in the shape of the page; the route shows it too
 * while it checks whether this user belongs in onboarding. Rendered with its own
 * key: React must not reuse a placeholder block as a real card, or that block
 * "moves" into place and counts as a layout shift.
 */
export function JobSearchHomeSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="h-9 w-56 animate-pulse rounded-lg bg-muted" />
      <div className="h-40 animate-pulse rounded-lg bg-muted" />
      <div className="h-24 animate-pulse rounded-lg bg-muted" />
      <div className="grid gap-3 lg:grid-cols-2 lg:gap-4">
        <div className="h-20 animate-pulse rounded-lg bg-muted" />
        <div className="h-20 animate-pulse rounded-lg bg-muted" />
      </div>
    </div>
  );
}

/**
 * "Tu búsqueda": the signed-in home, essentials only so a phone sees it in
 * about one screen: the assistant (MCP) announcement until hidden, one next
 * step, the next daily offer, and one row each for the weekly plan and the
 * applications. Everything else has its own page one tap away: all of today's
 * offers (/job-search/offers), the full plan (/job-search/plan), the
 * applications, and the numbers and badges in the profile (/profile/progress).
 */
export function JobSearchHome() {
  const t = useTranslations('jobSearch.home');
  const home = useQuery(api.jobSearch.getHome);
  const dailyOffersUi = isDailyOffersUiEnabled();
  const dailyOffers = useQuery(api.dailyOffers.listToday, dailyOffersUi ? {} : 'skip');
  // The assistant announcement is hidden per user; the shell has this query cached already.
  const currentUser = useQuery(api.users.currentUser);
  // The cards above the fold load their own data and change height when it lands
  // (the next step replaces its placeholder). Subscribing
  // here too, to the same shared queries, keeps a single skeleton until all of
  // them are in, so the page appears once instead of shifting card by card.
  const aboveTheFold = [
    useQuery(api.jobSearch.getNextAction),
    useQuery(api.organizationMemberships.listPendingInvitations),
    dailyOffersUi ? dailyOffers : null,
    currentUser,
    useQuery(api.jobSearch.getReminderSettings),
  ];

  if (home === undefined || aboveTheFold.includes(undefined)) {
    return <JobSearchHomeSkeleton key="skeleton" />;
  }
  if (home === null) return null;

  const offersShown = dailyOffersUi && !!dailyOffers?.enabled;

  return (
    <div key="home" className="space-y-4">
      <StudentOrganizationInvitations />
      <header>
        <h1 className="font-display text-2xl font-extrabold text-foreground sm:text-3xl">
          {home.firstName ? t('greeting', { name: home.firstName }) : t('greetingNoName')}
        </h1>
        <RemindersNotice />
      </header>

      {/* Phones: one column in priority order. Desktop: the next step and
          today's offer across, then the plan and applications rows side by side. */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-stretch lg:gap-4">
        <div className="min-w-0 lg:col-span-2" data-tour={TOUR_ANCHOR.nextStep}>
          <NextActionCard />
        </div>
        {offersShown && (
          <div className="min-w-0 lg:col-span-2">
            <DailyOffersCard uiEnabled={dailyOffersUi} variant="summary" />
          </div>
        )}
        {/* The assistant connection is an announcement: it follows the user's own next step. */}
        {currentUser && (
          <div className="min-w-0 lg:col-span-2">
            <McpAnnouncementCard userId={currentUser._id} />
          </div>
        )}
        <WeeklyPlanSummary plan={home.plan} className="min-w-0" />
        <HomeApplicationsSummary home={home} />
        <div className="min-w-0 empty:hidden lg:col-span-2">
          <MilestoneProgressPanel />
        </div>
      </div>

      <Link
        href="/profile/progress"
        className="inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent-link sm:min-h-8"
      >
        {t('progressLink')}
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
}
