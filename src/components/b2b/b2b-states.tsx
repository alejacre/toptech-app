'use client';

import { Building2, Lock, LogIn, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { useCurrentLocationRedirect } from '@/components/auth/use-current-location-redirect';
import { getAuthNavigationHref } from '@/lib/auth/redirect';

/** Title and list placeholder, the shape every page of this area has. */
export function B2BRouteLoading() {
  const t = useTranslations('b2b.common');
  const block = 'animate-pulse bg-muted motion-reduce:animate-none';

  return (
    <div role="status" aria-label={t('loading')} className="space-y-8">
      <div aria-hidden="true" className={`h-9 w-56 rounded-md ${block}`} />
      <div aria-hidden="true" className={`h-64 rounded-lg ${block}`} />
    </div>
  );
}

export function B2BAccessBoundary({
  isAuthenticated,
  hasAccess,
  children,
}: {
  isAuthenticated: boolean;
  hasAccess: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations('b2b.access');
  const redirect = useCurrentLocationRedirect();

  if (!isAuthenticated) {
    return (
      <AccessState
        icon={LogIn}
        title={t('loginTitle')}
        description={t('loginDescription')}
        action={
          <Button asChild>
            <Link href={getAuthNavigationHref('/auth/login', { redirect })}>{t('login')}</Link>
          </Button>
        }
      />
    );
  }

  if (!hasAccess) {
    return (
      <AccessState
        icon={Lock}
        title={t('noAccessTitle')}
        description={t('noAccessDescription')}
        action={
          <Button asChild variant="outline">
            <Link href="/job-search">{t('back')}</Link>
          </Button>
        }
      />
    );
  }

  return <>{children}</>;
}

export function B2BRouteError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('b2b.errors');
  const tCommon = useTranslations('b2b.common');

  return (
    <AccessState
      icon={Building2}
      title={t('routeTitle')}
      description={t('routeDescription')}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={onRetry}>
            <RefreshCw className="size-4" />
            {t('retry')}
          </Button>
          <Button asChild variant="ghost">
            <Link href="/organizations">{tCommon('backToOrganizations')}</Link>
          </Button>
        </div>
      }
    />
  );
}

function AccessState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: typeof Lock;
  title: string;
  description: string;
  action: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div className="max-w-lg text-center">
        <Icon className="mx-auto mb-4 size-6 text-muted-foreground" aria-hidden="true" />
        <h1 className="font-display text-2xl font-extrabold text-foreground">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
        <div className="mt-6 flex justify-center">{action}</div>
      </div>
    </div>
  );
}
