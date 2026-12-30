'use client';

import { useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { m } from 'framer-motion';
import { fadeInUp } from '@/lib/constants/animations';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/use-current-user';
import { getPathname, Link, useRouter } from '@/i18n/navigation';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { Spinner } from '@/components/shared/spinner';

export default function AdminLoginPage() {
  const t = useTranslations('admin.login');
  const { replace } = useRouter();
  const locale = useLocale();
  const { isLoading, isAuthenticated, user } = useCurrentUser();
  useEffect(() => {
    if (isLoading) return;

    if (!isAuthenticated) {
      // Back here after login, in the same locale.
      const redirect = getPathname({ href: '/admin/login', locale });
      replace(getAuthNavigationHref('/auth/login', { redirect, fromAdmin: true }));
    } else if (user?.isAdmin) {
      replace('/admin');
    }
  }, [isLoading, isAuthenticated, user, replace, locale]);

  if (isLoading || !isAuthenticated || user?.isAdmin) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" role="status">
        <Spinner size="lg" decorative />
        <span className="sr-only">{t('checking')}</span>
      </div>
    );
  }

  // Authenticated but not admin
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4">
      <m.div {...fadeInUp} className="w-full max-w-sm">
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          <h1 className="font-display text-2xl font-extrabold text-foreground mb-2">{t('deniedTitle')}</h1>
          <p className="text-muted-foreground text-sm mb-6">{t('deniedMessage')}</p>
          <Button asChild variant="outline" className="w-full">
            <Link href="/">
              <ArrowLeft aria-hidden="true" />
              {t('backHome')}
            </Link>
          </Button>
        </div>
      </m.div>
    </div>
  );
}
