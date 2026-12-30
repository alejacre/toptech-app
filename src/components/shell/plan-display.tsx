'use client';

import { Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MINUTE_METERED_FEATURES } from '@/lib/constants/billing';
import { UI_TO_BILLING_KEY } from '@/lib/tool-catalogue';
import { planNameKey, type PlanNameKey } from '@/lib/constants/plans';
import type { FeatureKey } from '@/lib/constants/design-tokens';

/**
 * Display-only helpers for the plan/quota surfaces in the app shell.
 * Server-side enforcement lives in Convex (ADR 0003); nothing here gates access.
 */
export interface EntitlementSnapshot {
  planCode: string;
  status: string;
  remainingByFeature: Partial<Record<string, number | null>>;
}

export type { PlanNameKey };

/** Plan codes with their own display name under `pages.profile.billing.planNames`. */
export function isPlanNameKey(code: string): code is PlanNameKey {
  return planNameKey(code) === code;
}

/** Free users, talk-pass holders and lapsed subscribers get an Upgrade CTA; paying users do not. */
export function needsUpgrade(entitlements: EntitlementSnapshot): boolean {
  return entitlements.planCode === 'free' || entitlements.planCode === 'live_pass' || entitlements.status === 'expired';
}

export type PlanStatusKey = 'active' | 'pastDue' | 'expired';

/** Compact status for the chip next to the plan name; null when there is nothing worth flagging. */
export function getPlanStatusKey(entitlements: EntitlementSnapshot): PlanStatusKey | null {
  const { planCode, status } = entitlements;
  if (planCode !== 'free') {
    if (status === 'active' || status === 'trialing') return 'active';
    if (status === 'past_due' || status === 'unpaid' || status === 'incomplete') return 'pastDue';
    return null;
  }
  // A free plan with a non-`none` status means a subscription lapsed (expired / canceled).
  return status !== 'none' ? 'expired' : null;
}

export type QuotaUnit = 'uses' | 'minutes';

/** Whether a nav feature's counter is in uses or in minutes. */
export function getFeatureUnit(uiKey: FeatureKey): QuotaUnit {
  const billingKey = UI_TO_BILLING_KEY[uiKey];
  return billingKey && MINUTE_METERED_FEATURES.has(billingKey) ? 'minutes' : 'uses';
}

/**
 * Remaining uses for a nav feature. `undefined` means "no counter": either the
 * feature is not metered (job tracker, resources) or the plan is unlimited (null).
 */
export function getFeatureRemaining(entitlements: EntitlementSnapshot, uiKey: FeatureKey): number | null | undefined {
  const billingKey = UI_TO_BILLING_KEY[uiKey];
  if (!billingKey) return undefined;
  const remaining = entitlements.remainingByFeature[billingKey];
  // `null` is meaningful: the feature is metered but this plan has no cap, so
  // the nav shows an infinity marker instead of hiding the counter entirely.
  if (remaining === null) return null;
  return remaining ?? undefined;
}

/**
 * Muted counter at the end of a nav item: remaining uses (or minutes, for the
 * voice interview), an infinity marker on unlimited plans, or a lock once the
 * feature is exhausted.
 */
export function NavRemaining({ remaining, unit = 'uses' }: { remaining: number | null; unit?: QuotaUnit }) {
  const t = useTranslations('shell.plan');

  if (remaining === null) {
    return (
      <span className="ml-auto shrink-0 text-xs text-muted-foreground" data-testid="nav-remaining-unlimited">
        <span aria-hidden="true">∞</span>
        <span className="sr-only">{t('unlimited')}</span>
      </span>
    );
  }

  if (remaining <= 0) {
    return (
      <span className="ml-auto flex shrink-0 items-center text-muted-foreground" data-testid="nav-remaining-lock">
        <Lock className="size-3.5" aria-hidden="true" />
        <span className="sr-only">{t(unit === 'minutes' ? 'exhaustedMinutes' : 'exhausted')}</span>
      </span>
    );
  }

  const label = t(unit === 'minutes' ? 'remainingMinutes' : 'remaining', { count: remaining });
  return (
    // The tooltip names the bare number for sighted users; the sr-only copy does it for screen readers.
    <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground" data-testid="nav-remaining">
      <span aria-hidden="true" title={label}>
        {unit === 'minutes' ? t('minutesShort', { count: remaining }) : remaining}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
