'use client';

import { UserPlus, Crown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { IconCircle } from '@/components/shared/icon-circle';
import { Link } from '@/i18n/navigation';
import { useCurrentLocationRedirect } from '@/components/auth/use-current-location-redirect';
import { getAuthNavigationHref } from '@/lib/auth/redirect';

interface GuestPreviewProps {
  children: React.ReactNode;
  variant?: 'free' | 'paid';
}

export function GuestPreview({ children, variant = 'free' }: GuestPreviewProps) {
  const t = useTranslations('auth.guestPreview');
  const redirect = useCurrentLocationRedirect();
  const isPaid = variant === 'paid';

  return (
    <div>
      {children}

      <div className="mt-6" data-testid="guest-preview-cta">
        <div className="bg-card border border-border rounded-lg p-6 sm:p-8 text-center">
          <IconCircle icon={isPaid ? Crown : UserPlus} size="md" className="mx-auto mb-4" />

          <h2 className="font-display text-lg font-bold text-foreground mb-1">{t('title')}</h2>

          <p className="text-sm text-muted-foreground mb-5">{t(isPaid ? 'subtitlePaid' : 'subtitleFree')}</p>

          <div className="flex flex-col sm:flex-row gap-2 justify-center max-w-xs mx-auto">
            <Link href={getAuthNavigationHref('/auth/signup', { redirect })} className="block flex-1">
              <Button size="lg" className="w-full">
                {t('signup')}
              </Button>
            </Link>

            <Link href={getAuthNavigationHref('/auth/login', { redirect })} className="block flex-1">
              <Button variant="outline" size="lg" className="w-full">
                {t('login')}
              </Button>
            </Link>
          </div>

          {isPaid && (
            <Link
              href="/pricing"
              className="mt-3 inline-flex min-h-6 items-center text-xs text-accent-link underline underline-offset-2 hover:opacity-80"
            >
              {t('seePlans')}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
