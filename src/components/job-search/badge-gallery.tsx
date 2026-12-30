'use client';

import { useEffect, useRef } from 'react';
import { useQuery } from 'convex/react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  CalendarCheck,
  ChevronRight,
  Crown,
  Flame,
  Lock,
  Mic,
  Rocket,
  Send,
  Shield,
  Star,
  Target,
  Trophy,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { BADGES, type BadgeDefinition, type BadgeIcon } from '@/lib/constants/badges';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { cn } from '@/lib/utils';

const BADGE_ICONS: Record<BadgeIcon, LucideIcon> = {
  trophy: Trophy,
  star: Star,
  flame: Flame,
  target: Target,
  rocket: Rocket,
  crown: Crown,
  zap: Zap,
  shield: Shield,
  send: Send,
  mic: Mic,
  calendar: CalendarCheck,
};

function BadgeTile({ badge, unlockedAt }: { badge: BadgeDefinition; unlockedAt?: number }) {
  const t = useTranslations('badges');
  const format = useFormatter();
  const Icon = BADGE_ICONS[badge.icon];
  const earned = unlockedAt !== undefined;
  const name = t(`items.${badge.id}.name`);

  return (
    <li
      className="flex items-center gap-3"
      aria-label={earned ? t('earnedLabel', { name }) : t('lockedLabel', { name })}
    >
      <span
        className={cn(
          'relative flex size-11 shrink-0 items-center justify-center rounded-full border',
          earned ? 'border-accent/40 bg-accent/10 text-accent-link' : 'border-border bg-muted text-muted-foreground',
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
        {!earned && (
          <Lock className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full bg-card p-0.5" aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0">
        <span className={cn('block text-sm', earned ? 'font-bold text-foreground' : 'text-muted-foreground')}>
          {name}
        </span>
        <span className="block text-xs text-muted-foreground">
          {earned
            ? t('earnedOn', { date: format.dateTime(unlockedAt, { dateStyle: 'medium' }) })
            : t(`items.${badge.id}.description`)}
        </span>
      </span>
    </li>
  );
}

/**
 * Every badge, so progress is visible beyond the 5 s toast: the earned ones
 * first, then the pending ones folded under one row (open while none is earned).
 */
export function BadgeGallery({ surface = 'profile' }: { surface?: 'profile' | 'home' }) {
  const t = useTranslations('badges');
  const userBadges = useQuery(api.achievements.getUserBadges);
  const track = useJobSearchEvents();
  const tracked = useRef(false);

  const earned = new Map((userBadges ?? []).map((badge) => [badge.badgeId, badge.unlockedAt]));
  const earnedBadges = BADGES.filter((badge) => earned.has(badge.id));
  const pendingBadges = BADGES.filter((badge) => !earned.has(badge.id));
  const earnedCount = earnedBadges.length;

  useEffect(() => {
    if (userBadges === undefined || tracked.current) return;
    tracked.current = true;
    track('badge_viewed', { surface, badge: 'gallery', count: earnedCount });
  }, [userBadges, track, surface, earnedCount]);

  return (
    <section id="logros" aria-labelledby="badge-gallery-title" className="scroll-mt-24">
      <h2 id="badge-gallery-title" className="mb-4 font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>
      {userBadges === undefined ? (
        <div className="h-40 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
      ) : (
        <div className="space-y-3">
          {earnedCount > 0 ? (
            <ul aria-label={t('earnedTitle')} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {earnedBadges.map((badge) => (
                <BadgeTile key={badge.id} badge={badge} unlockedAt={earned.get(badge.id)} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('noneEarned')}</p>
          )}
          {pendingBadges.length > 0 && (
            <details className="group" open={earnedCount === 0}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-foreground [&::-webkit-details-marker]:hidden">
                {t('pendingTitle')}
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <ul aria-label={t('pendingTitle')} className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {pendingBadges.map((badge) => (
                  <BadgeTile key={badge.id} badge={badge} />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
