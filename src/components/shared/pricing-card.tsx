'use client';

import { Check, Lock, ShieldCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import {
  BILLING_PRICES,
  DISPLAY_FEATURE_KEYS,
  MINUTE_METERED_FEATURES,
  PLAN_LIMITS_DISPLAY,
  type DisplayFeatureKey,
} from '@/lib/constants/billing';
import { formatEur } from '@/lib/utils/format-price';
import { FREE_PREVIEW_BRAND_BOOST_PRIORITIES, FREE_PREVIEW_CV_ROAST_REWRITES } from '@/lib/billing/free-preview';

export type PlanId = 'free' | 'pro';

/** The plan that carries the "Recommended" badge and the accent CTA. */
const RECOMMENDED_PLAN_ID: PlanId = 'pro';

export function isRecommendedPlan(planId: PlanId): boolean {
  return planId === RECOMMENDED_PLAN_ID;
}

/** Extra benefits listed above the model line, under `plans.<id>.perks.<key>`. */
const PLAN_PERKS: Record<PlanId, readonly string[]> = {
  free: [],
  pro: ['setup'],
};

export const PLAN_PRICES_EUR: Record<PlanId, number> = {
  free: 0,
  pro: BILLING_PRICES.proOneOffEur,
};

/** Free tools whose trial is partial or capped: the card says what the one use includes. */
const FREE_LIMIT_NOTES: ReadonlySet<DisplayFeatureKey> = new Set(['cvRoast', 'linkedin', 'mockInterview']);

function formatLimitLabel(
  planId: PlanId,
  feature: DisplayFeatureKey,
  limitValue: number,
  t: ReturnType<typeof useTranslations>,
): string {
  if (limitValue <= 0) return t('limits.locked');
  if (planId === 'free' && FREE_LIMIT_NOTES.has(feature)) {
    return t(`limits.free.${feature}`, {
      count: limitValue,
      rewrites: FREE_PREVIEW_CV_ROAST_REWRITES,
      priorities: FREE_PREVIEW_BRAND_BOOST_PRIORITIES,
    });
  }
  return t(MINUTE_METERED_FEATURES.has(feature) ? 'limits.minutes' : 'limits.uses', { count: limitValue });
}

interface PricingCardContentProps {
  planId: PlanId;
  showRecommendedBadge?: boolean;
  isCurrentPlan?: boolean;
  children: React.ReactNode;
}

export function PricingCardContent({
  planId,
  showRecommendedBadge = true,
  isCurrentPlan = false,
  children,
}: PricingCardContentProps): React.ReactElement {
  const t = useTranslations('pages.pricing');
  const locale = useLocale();

  const isPremiumTier = planId !== 'free';
  const isRecommended = isRecommendedPlan(planId);
  const model = t(isPremiumTier ? 'model.sonnet' : 'model.haiku');

  const limits = PLAN_LIMITS_DISPLAY[planId];

  return (
    <div className="relative h-full">
      {(isCurrentPlan || (isRecommended && showRecommendedBadge)) && (
        <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-10">
          <span className="inline-block px-3 py-1 rounded-full bg-accent text-accent-foreground text-xs font-bold">
            {isCurrentPlan ? t('currentPlan') : t('recommended')}
          </span>
        </div>
      )}

      <div
        className={cn(
          'h-full rounded-lg border p-6 flex flex-col',
          isRecommended && 'border-accent/50 bg-accent/5 ring-1 ring-accent/20',
          isPremiumTier && !isRecommended && 'border-accent/30 bg-card',
          !isPremiumTier && 'border-border/40 bg-muted/30',
        )}
      >
        {/* Plan name + price */}
        <div className="mb-5">
          <p className="font-display font-bold text-foreground mb-1">{t(`plans.${planId}.name`)}</p>
          <div className="flex items-end gap-1.5">
            <span className="font-display text-3xl font-bold text-foreground">
              {formatEur(PLAN_PRICES_EUR[planId], locale)}
            </span>
            <span className="text-sm text-muted-foreground mb-1">/ {t(`plans.${planId}.period`)}</span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{t(`plans.${planId}.description`)}</p>
          {isPremiumTier && <p className="mt-2 text-sm text-foreground">{t(`plans.${planId}.highlight`)}</p>}
        </div>

        {/* Perks + model */}
        <ul className="mb-4 space-y-2 text-sm text-muted-foreground">
          {PLAN_PERKS[planId].map((perk) => (
            <li key={perk} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 text-accent-link flex-shrink-0" />
              <span>{t(`plans.${planId}.perks.${perk}`)}</span>
            </li>
          ))}
          <li className="flex items-center gap-2">
            <Check className="size-4 text-accent-link flex-shrink-0" />
            {model}
          </li>
        </ul>

        {/* Per-tool limits: a tool the plan grants none of shows locked. */}
        <ul className="space-y-2 mb-5 flex-1">
          {DISPLAY_FEATURE_KEYS.map((feat) => {
            const limitValue = limits[feat];
            const isAvailable = limitValue > 0;

            return (
              <li
                key={feat}
                // Locked rows stay AA-readable: the lock icon and "No disponible" set them apart, not a faded tone.
                className={cn(
                  'flex items-start justify-between gap-4 text-sm',
                  isAvailable ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                <span className="shrink-0">{t(`features.${feat}`)}</span>
                <span className="flex items-center gap-1.5 text-right tabular-nums">
                  {!isAvailable && <Lock aria-hidden="true" className="size-3.5 flex-shrink-0" />}
                  {formatLimitLabel(planId, feat, limitValue, t)}
                </span>
              </li>
            );
          })}
        </ul>

        {/* Guarantee banner */}
        {isPremiumTier && (
          <p className="mb-5 flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 flex-shrink-0" aria-hidden="true" />
            {t('guarantee')}
          </p>
        )}

        {/* CTA slot */}
        {children}
      </div>
    </div>
  );
}
