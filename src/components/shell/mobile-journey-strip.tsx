'use client';

import { ArrowRight } from 'lucide-react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { COMPLETABLE_TOOLS } from '@/lib/tool-catalogue';
import { useJourneyProgress } from '@/lib/contexts/journey-progress';
import { APP_NAV_TRANSITION } from './utils';

/**
 * Progress and next step for small screens, where the menu with its checks is
 * closed: completed/total, and the server's next step (as on the home card).
 */
export function MobileJourneyStrip() {
  const t = useTranslations('dashboard.journey');
  const tStrip = useTranslations('shell.mobileJourney');
  const tAction = useTranslations('jobSearch.nextAction');
  const { completedTools, history, isLoading } = useJourneyProgress();
  const nextAction = useQuery(api.jobSearch.getNextAction);

  if (isLoading || !history) return null;

  const total = COMPLETABLE_TOOLS.length;
  const completed = completedTools.length;

  return (
    <nav
      aria-label={t('title')}
      className="lg:hidden sticky top-14 z-30 border-b border-border bg-card/80 backdrop-blur-sm"
    >
      <div className="flex h-11 items-center justify-between gap-3 px-4">
        <p className="truncate text-xs text-muted-foreground">{t('progress', { completed, total })}</p>

        {nextAction && (
          <Link
            href={nextAction.href}
            transitionTypes={APP_NAV_TRANSITION}
            aria-current="step"
            className="flex min-h-11 shrink-0 items-center gap-1 rounded-md text-xs font-bold text-accent-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="truncate max-w-[45vw]">
              {tStrip('next')}: {tAction(`${nextAction.kind}.cta`)}
            </span>
            <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
          </Link>
        )}
      </div>
    </nav>
  );
}
