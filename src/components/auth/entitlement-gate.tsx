'use client';

import { useEffect, useRef } from 'react';
import { m } from 'framer-motion';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { fadeInUp } from '@/lib/constants/animations';
import { Crown } from 'lucide-react';
import { IconCircle } from '@/components/shared/icon-circle';
import { Spinner } from '@/components/shared/spinner';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { useFeatureRemaining } from '@/hooks/use-entitlements';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';

/** Plan-limit key for each gated tool counted in uses (mock interview counts minutes). */
const USE_LIMIT_KEYS: Partial<Record<FeatureKey, keyof typeof PLAN_LIMITS_DISPLAY.pro>> = {
  cv: 'cvRoast',
  salary: 'salary',
  linkedin: 'linkedin',
  coverLetter: 'coverLetter',
  resume: 'resumeBuilder',
};

/** Records one paywall_viewed per mount of the upsell. */
function PaywallViewed({ feature }: { feature: FeatureKey }) {
  const track = useJobSearchEvents();
  const tracked = useRef(false);
  useEffect(() => {
    if (tracked.current) return;
    tracked.current = true;
    track('paywall_viewed', { surface: 'tool', feature });
  }, [track, feature]);
  return null;
}

interface EntitlementGateProps {
  featureKey: FeatureKey;
  children: React.ReactNode;
}

export function EntitlementGate({ featureKey, children }: EntitlementGateProps) {
  const remaining = useFeatureRemaining(featureKey);
  const t = useTranslations('auth.entitlementGate');
  const track = useJobSearchEvents();
  if (remaining === undefined) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner />
      </div>
    );
  }

  // Upsell card when free uses exhausted
  if (remaining === 0) {
    const limitKey = USE_LIMIT_KEYS[featureKey];
    const subtitle = limitKey ? t('subtitleWithCounts', { pro: PLAN_LIMITS_DISPLAY.pro[limitKey] }) : t('subtitle');
    return (
      <m.div {...fadeInUp}>
        <PaywallViewed feature={featureKey} />
        <div className="bg-card border border-border rounded-lg p-6 sm:p-8 text-center">
          <IconCircle icon={Crown} size="md" className="mx-auto mb-4" />

          <h3 className="font-display text-lg font-bold text-foreground mb-1">{t('title')}</h3>

          <p className="text-sm text-muted-foreground mb-5">{subtitle}</p>

          <Button asChild size="lg" className="w-full max-w-xs mx-auto">
            <Link href="/pricing" onClick={() => track('upgrade_started', { surface: 'paywall', feature: featureKey })}>
              {t('cta')}
            </Link>
          </Button>
        </div>
      </m.div>
    );
  }

  return <>{children}</>;
}
