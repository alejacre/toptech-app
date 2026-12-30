'use client';

import { CreditCard, Crown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useTimedLicense } from '@/hooks/use-timed-license';
import { formatLicenseDate, formatLicenseTime } from '@/lib/timed-licenses/format';
import { getPlanStatusKey, isPlanNameKey, needsUpgrade } from './plan-display';

interface SidebarPlanBadgeProps {
  collapsed?: boolean;
  className?: string;
}

/**
 * Plan name, a chip when the plan has a problem, and an Upgrade CTA for the app shell.
 * Display only: quotas are enforced server-side (ADR 0003).
 */
export function SidebarPlanBadge({ collapsed = false, className }: SidebarPlanBadgeProps) {
  const entitlements = useEntitlements();
  const t = useTranslations('shell.plan');
  const tPlans = useTranslations('pages.profile.billing.planNames');
  const locale = useLocale();
  const license = useTimedLicense();

  if (entitlements === undefined) {
    return (
      <div
        data-testid="plan-badge-skeleton"
        aria-hidden="true"
        className={cn(
          'animate-pulse rounded-lg bg-secondary/50',
          collapsed ? 'mx-auto size-9' : 'h-9 w-full',
          className,
        )}
      />
    );
  }

  // A talk pass only shows for an account it actually serves: the server says
  // live_pass, or the account is on Free (or a lapsed plan) and the pass has
  // just started. A paid or admin account that redeemed keeps its own plan.
  // Upgrade stays on offer during the pass.
  const passApplies = license !== null && needsUpgrade(entitlements);
  const onLivePass = passApplies && (entitlements.planCode === 'live_pass' || license?.phase === 'active');
  const planCode = onLivePass ? 'live_pass' : entitlements.planCode;
  const planName = isPlanNameKey(planCode) ? tPlans(planCode) : planCode;
  const upgrade = needsUpgrade(entitlements);
  // An active plan is the normal case; only a problem gets a chip.
  const status = onLivePass ? null : getPlanStatusKey(entitlements);
  const statusKey = status === 'active' ? null : status;

  if (collapsed) {
    if (upgrade) {
      return (
        <Link
          href="/pricing"
          title={t('upgrade')}
          aria-label={t('upgrade')}
          className={cn(
            'mx-auto flex size-9 items-center justify-center rounded-lg text-accent-link transition-colors hover:bg-secondary/80',
            className,
          )}
        >
          <Crown className="size-5" aria-hidden="true" />
        </Link>
      );
    }
    return (
      <div
        role="img"
        title={planName}
        aria-label={planName}
        className={cn('mx-auto flex size-9 items-center justify-center rounded-lg text-muted-foreground', className)}
      >
        <CreditCard className="size-5" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className={cn('space-y-1.5 px-3 py-2', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-sm font-normal text-foreground">{planName}</p>
        {statusKey && (
          <span
            data-testid="plan-status-chip"
            className={cn(
              'shrink-0 rounded-full border px-1.5 py-0.5 text-2xs font-bold',
              statusKey === 'pastDue' && 'border-warning/30 bg-warning/10 text-warning',
              statusKey === 'expired' && 'border-border bg-secondary text-muted-foreground',
            )}
          >
            {t(statusKey)}
          </span>
        )}
      </div>

      {passApplies && license && (
        <p className="text-xs tabular-nums text-accent-link" data-testid="plan-live-pass">
          {license.phase === 'active'
            ? t('livePassUntil', { time: formatLicenseTime(license.endsAt, locale) })
            : t('livePassUpcoming', {
                date: formatLicenseDate(license.startsAt, locale),
                time: formatLicenseTime(license.startsAt, locale),
              })}
        </p>
      )}

      {upgrade && (
        <Button asChild variant="outline" size="sm" className="w-full gap-2">
          <Link href="/pricing">
            <Crown className="size-4" aria-hidden="true" />
            {t('upgrade')}
          </Link>
        </Button>
      )}
    </div>
  );
}
