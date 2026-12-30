'use client';

import { m } from 'framer-motion';
import { fadeInUp } from '@/lib/constants/animations';
import { Lock } from 'lucide-react';
import { IconCircle } from '@/components/shared/icon-circle';
import { Spinner } from '@/components/shared/spinner';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { isAppClosed } from '@/lib/app-closed/flag';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { GuestPreview } from '@/components/auth/guest-preview';
import { useCurrentLocationRedirect } from '@/components/auth/use-current-location-redirect';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { FREE_PLAN_PER_FEATURE_LIMITS, type FeatureKey } from '@/lib/constants/plan-limits';

interface AuthGateProps {
  children: React.ReactNode;
  previewContent?: React.ReactNode;
  /** The plan feature behind the gate: a guest preview of a tool the Free plan has no uses of says it is paid. */
  feature?: FeatureKey;
}

/**
 * Wrapper that shows a login prompt if the user is not authenticated.
 * Wraps feature pages to enforce login before use.
 */
export function AuthGate({ children, previewContent, feature }: AuthGateProps) {
  const { isLoading, isAuthenticated } = useGuestFirstAuth();
  const t = useTranslations('auth.gate');
  const redirect = useCurrentLocationRedirect();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (!isAuthenticated) {
    if (previewContent) {
      const variant = feature && FREE_PLAN_PER_FEATURE_LIMITS[feature] === 0 ? 'paid' : 'free';
      return <GuestPreview variant={variant}>{previewContent}</GuestPreview>;
    }

    return (
      <m.div {...fadeInUp} className="max-w-sm mx-auto py-12 px-4">
        <div className="bg-card border border-border rounded-lg p-6 sm:p-8 text-center">
          <IconCircle icon={Lock} className="mx-auto mb-6" />

          <h2 className="font-display text-xl sm:text-2xl font-bold text-foreground mb-6">{t('title')}</h2>

          <div className="space-y-3">
            <Link href={getAuthNavigationHref('/auth/login', { redirect })} className="block">
              <Button size="lg" className="w-full">
                {t('login')}
              </Button>
            </Link>

            {!isAppClosed() && (
              <Link href={getAuthNavigationHref('/auth/signup', { redirect })} className="block">
                <Button variant="outline" size="lg" className="w-full">
                  {t('signup')}
                </Button>
              </Link>
            )}
          </div>
        </div>
      </m.div>
    );
  }

  return <>{children}</>;
}
