'use client';

import { useEffect, useRef } from 'react';
import { useInView } from 'framer-motion';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { SectionHeader } from '../shared/section-header';
import { LANDING_VERSION } from '../shared/constants';
import { PLAN_PRICES_EUR, isRecommendedPlan, type PlanId } from '@/components/shared/pricing-card';
import { FREE_PLAN_COPY_VALUES } from '@/lib/constants/billing';
import { SPACING } from '@/lib/constants/design-tokens';
import { formatEur } from '@/lib/utils/format-price';
import { cn } from '@/lib/utils';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';

const PLANS: PlanId[] = ['free', 'pro'];

/**
 * Paid plans deep-link into the pricing page with checkout intent so the
 * visitor lands on Stripe (after login, if needed) instead of choosing twice.
 */
function getPlanHref(planId: PlanId): string {
  if (planId === 'free') return '/auth/signup';
  return `/pricing?plan=${planId}&checkout=1`;
}

function CompactPlanCard({ planId }: { planId: PlanId }): React.ReactNode {
  const t = useTranslations('pages.pricing');
  const tLanding = useTranslations('landing.pricing');
  const locale = useLocale();
  const { captureEvent } = usePostHogCapture();
  const isRecommended = isRecommendedPlan(planId);
  // Read one by one so the Free numbers come from the plan tables.
  const points = (tLanding.raw(`plans.${planId}`) as string[]).map((_, i) =>
    tLanding(`plans.${planId}.${i}`, FREE_PLAN_COPY_VALUES),
  );

  return (
    <div
      className={cn(
        'relative flex h-full flex-col rounded-lg border p-6',
        isRecommended ? 'border-accent bg-accent/5' : 'border-border/60 bg-card',
        // Pro leads the stack on mobile; desktop keeps the Free → Pro reading order.
        isRecommended && 'order-first md:order-none',
      )}
    >
      {isRecommended && (
        <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-1 text-xs font-bold text-accent-foreground">
          {t('recommended')}
        </span>
      )}

      <h3 className="font-display text-lg font-bold text-foreground">{t(`plans.${planId}.name`)}</h3>
      <p className="mt-1 flex items-baseline gap-1.5">
        <span className="font-display text-3xl font-extrabold text-foreground">
          {formatEur(PLAN_PRICES_EUR[planId], locale)}
        </span>
        <span className="text-sm text-muted-foreground">/ {t(`plans.${planId}.period`)}</span>
      </p>
      {isRecommended && <p className="mt-1 text-sm text-muted-foreground">{t(`plans.${planId}.highlight`)}</p>}
      <ul className="mt-5 mb-6 flex-1 space-y-2.5 text-sm text-foreground">
        {points.map((point) => (
          <li key={point} className="flex items-start gap-2">
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent-link" />
            <span>{point}</span>
          </li>
        ))}
      </ul>

      <Button asChild variant={isRecommended ? 'default' : 'outline'} className="min-h-11 w-full">
        <Link
          href={getPlanHref(planId)}
          onClick={() =>
            captureEvent('pricing_cta_click', {
              plan: planId,
              location: 'pricing_card',
              section: 'pricing',
              landing_version: LANDING_VERSION,
            })
          }
        >
          {t(`plans.${planId}.cta`)}
        </Link>
      </Button>
    </div>
  );
}

export default function LandingPricingSection(): React.ReactNode {
  const t = useTranslations('landing.pricing');
  const tPricing = useTranslations('pages.pricing');
  const { captureEvent, captureCta } = usePostHogCapture();

  const sectionRef = useRef<HTMLElement>(null);
  const sectionInView = useInView(sectionRef, { once: true, margin: '-100px' });
  const viewedRef = useRef(false);

  useEffect(() => {
    if (sectionInView && !viewedRef.current) {
      viewedRef.current = true;
      captureEvent('pricing_view', { section: 'pricing', landing_version: LANDING_VERSION });
    }
  }, [sectionInView, captureEvent]);

  return (
    <section ref={sectionRef} id="pricing" aria-labelledby="pricing-title" className={SPACING.section.sm}>
      <div className="container mx-auto max-w-5xl px-4">
        <SectionHeader
          id="pricing-title"
          title={tPricing('title')}
          subtitle={tPricing('subtitle')}
          align="center"
          className="mb-10"
        />

        <div className="mx-auto flex max-w-3xl flex-col gap-6 md:grid md:grid-cols-2 md:gap-5">
          {PLANS.map((planId) => (
            <CompactPlanCard key={planId} planId={planId} />
          ))}
        </div>

        {/* Guarantee, then the way to the full comparison */}
        <p className="mx-auto mt-6 flex max-w-3xl items-start gap-3 text-sm text-muted-foreground">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
          {tPricing('guarantee')}
        </p>

        <div className="mt-6 flex flex-col items-center justify-center gap-x-8 gap-y-1 sm:flex-row">
          <Link
            href="/pricing"
            onClick={() => captureCta('pricing_view_all', { landing_version: LANDING_VERSION })}
            className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-accent-link underline-offset-4 hover:underline"
          >
            {t('viewAll')}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
          <Link
            href="/enterprise"
            onClick={() => captureCta('pricing_enterprise', { landing_version: LANDING_VERSION })}
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {tPricing('enterprise.label')} {tPricing('enterprise.cta')}
          </Link>
        </div>
      </div>
    </section>
  );
}
