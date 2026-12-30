'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ChevronRight, CreditCard, Shield, Trophy, User, UserCircle, UserX, type LucideIcon } from 'lucide-react';
import { api } from '../../../../../../convex/_generated/api';
import { Link, usePathname } from '@/i18n/navigation';
import { useCurrentUser } from '@/hooks/use-current-user';
import { BADGES } from '@/lib/constants/badges';
import { isAppClosed } from '@/lib/app-closed/flag';
import { cn } from '@/lib/utils';
import { getBillingState, planNameKey } from '../_lib/billing-state';

/** The profile subpages, in list order. Two groups: your plan and progress, then your account. */
const PROFILE_SECTIONS = [
  ['plan', 'professional', 'progress'],
  ['personal', 'privacy', 'account'],
] as const;

export type ProfileSection = (typeof PROFILE_SECTIONS)[number][number];

const ICONS: Record<ProfileSection, LucideIcon> = {
  plan: CreditCard,
  professional: UserCircle,
  progress: Trophy,
  personal: User,
  privacy: Shield,
  account: UserX,
};

/** The short value each row shows on the right ("Plan Pro", "5 de 17"); null while loading or when there is none. */
function useRowValues(): Partial<Record<ProfileSection, string>> {
  const t = useTranslations('pages.profile');
  const tBadges = useTranslations('badges');
  const { user } = useCurrentUser();
  const enabled = user ? {} : 'skip';
  const billingProfile = useQuery(api.billing.getMyBillingProfile, enabled);
  const onboardingProfile = useQuery(api.onboarding.getMyProfile, enabled);
  const userBadges = useQuery(api.achievements.getUserBadges, enabled);

  const values: Partial<Record<ProfileSection, string>> = {};
  if (billingProfile !== undefined) {
    const { planCode } = getBillingState(billingProfile);
    const key = planNameKey(planCode);
    values.plan = key ? t(`billing.planNames.${key}` as Parameters<typeof t>[0]) : planCode;
  }
  if (onboardingProfile !== undefined) {
    values.professional =
      onboardingProfile?.structuredProfile?.targetRole ??
      (onboardingProfile ? t('nav.professionalDone') : t('nav.professionalEmpty'));
  }
  if (userBadges !== undefined) {
    const earnedIds = new Set(userBadges.map((badge) => badge.badgeId));
    const earned = BADGES.filter((badge) => earnedIds.has(badge.id)).length;
    values.progress = tBadges('count', { earned, total: BADGES.length });
  }
  if (user) values.personal = user.name || user.email || undefined;
  return values;
}

/**
 * The profile as a settings list: one row per subpage, each with its current
 * value, like iOS Settings. Used as the /profile page and, on desktop, beside
 * the open subpage.
 */
export function ProfileNav({ className }: { className?: string }) {
  const t = useTranslations('pages.profile.nav');
  const pathname = usePathname();
  const values = useRowValues();
  // Tools closed: only the account group stays (its pages: `lib/app-closed/routes.ts`).
  const groups = isAppClosed() ? PROFILE_SECTIONS.slice(1) : PROFILE_SECTIONS;

  return (
    <nav aria-label={t('label')} className={cn('space-y-4', className)}>
      {groups.map((group, index) => (
        <ul key={index} className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {group.map((section) => {
            const href = `/profile/${section}`;
            const active = pathname === href;
            const Icon = ICONS[section];
            return (
              <li key={section}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-14 items-center gap-3 px-4 py-2 transition-colors hover:bg-muted focus-visible:bg-muted',
                    active && 'bg-muted',
                  )}
                >
                  <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-sm font-bold text-foreground">{t(section)}</span>
                  {values[section] && (
                    <span className="max-w-[45%] truncate text-xs text-muted-foreground">{values[section]}</span>
                  )}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      ))}
    </nav>
  );
}
