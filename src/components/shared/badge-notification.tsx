'use client';

import { useState, useEffect } from 'react';
import { useConvexAuth, useQuery } from 'convex/react';
import { m, AnimatePresence } from 'framer-motion';
import { Trophy, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { BADGE_MAP } from '@/lib/constants/badges';
import { Link, usePathname } from '@/i18n/navigation';
import { useOverlayTurn } from '@/lib/first-visit-overlays';

const LAST_BADGE_TS_KEY = 'toptech-last-badge-ts';

function readLastTs(): number {
  if (typeof window === 'undefined') return 0;
  const stored = localStorage.getItem(LAST_BADGE_TS_KEY);
  return stored ? Number(stored) : 0;
}

const TOAST_MS = 5000;

/** Work areas where a candidate's achievement would only cover the page. */
const STAFF_AREAS = /^\/(admin|organizations)(\/|$)/;

/**
 * Watches for new badges and shows a toast notification.
 * Uses localStorage to track the timestamp of the last seen badge.
 */
export function BadgeNotification() {
  const tAria = useTranslations('common.aria');
  const tBadges = useTranslations('badges');
  // Mounted on every page: guests have no badges, so they hold no subscription.
  const { isAuthenticated } = useConvexAuth();
  const userBadges = useQuery(api.achievements.getUserBadges, isAuthenticated ? {} : 'skip');
  // The toast shows for the newest badge unlocked after `seenTs`; it goes away
  // when the toast times out (`seenTs` catches up) or the user dismisses it.
  const [seenTs, setSeenTs] = useState<number>(readLastTs);
  const [dismissedTs, setDismissedTs] = useState(0);

  const inStaffArea = STAFF_AREAS.test(usePathname());
  const blocked = !useOverlayTurn('toast') || inStaffArea;

  const newest =
    userBadges && userBadges.length > 0 ? userBadges.reduce((max, b) => Math.max(max, b.unlockedAt), 0) : 0;
  const hasNewBadge = newest > seenTs && !blocked;

  const newBadge = hasNewBadge ? userBadges?.find((b) => b.unlockedAt === newest) : undefined;
  const def = newBadge ? BADGE_MAP[newBadge.badgeId] : undefined;
  const visible = def && dismissedTs !== newest ? tBadges('unlocked', { name: tBadges(`items.${def.id}.name`) }) : null;

  // A new badge is persisted as seen right away, so a reload never re-announces
  // it; the in-memory marker follows once the toast has had its time.
  useEffect(() => {
    if (!hasNewBadge) return;
    localStorage.setItem(LAST_BADGE_TS_KEY, String(newest));
    const timer = setTimeout(() => setSeenTs(newest), TOAST_MS);
    return () => clearTimeout(timer);
  }, [hasNewBadge, newest]);

  return (
    <AnimatePresence>
      {visible && (
        <m.div
          initial={{ opacity: 0, y: 50, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          transition={{ type: 'spring', damping: 20, stiffness: 300 }}
          className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 lg:inset-x-auto lg:bottom-6 lg:right-6 bg-card border border-accent/30 rounded-lg shadow-lg px-5 py-4 flex items-center gap-3 max-w-sm"
        >
          <Trophy className="size-5 shrink-0 text-accent-link" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-foreground">{visible}</p>
            <Link
              href="/profile/progress"
              onClick={() => setDismissedTs(newest)}
              className="mt-1 inline-flex min-h-11 items-center text-xs font-bold text-accent-link sm:min-h-0"
            >
              {tBadges('viewAll')}
            </Link>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setDismissedTs(newest)}
            aria-label={tAria('close')}
            className="flex-shrink-0"
          >
            <X className="size-4" />
          </Button>
        </m.div>
      )}
    </AnimatePresence>
  );
}
