'use client';

import { m } from 'framer-motion';
import { staggerItem } from '@/lib/constants/animations';
import { Lock, FileX, ArrowLeft } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { IconCircle } from './icon-circle';
import { Spinner } from './spinner';

interface DetailPageLoadingProps {
  message?: string;
}

interface DetailPageNotFoundProps {
  title?: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
}

interface DetailPageUnauthorizedProps {
  isAuthenticated: boolean;
  backHref?: string;
  backLabel?: string;
}

function DetailStateFrame({ children }: { children: React.ReactNode }): React.ReactNode {
  return (
    <div className="min-h-[60vh] flex flex-col justify-center">
      <div className="container mx-auto px-4 py-8 max-w-4xl">{children}</div>
    </div>
  );
}

export function DetailPageLoading({ message }: DetailPageLoadingProps): React.ReactNode {
  const t = useTranslations('pages.detailStates');
  const displayMessage = message ?? t('loading');
  return (
    <DetailStateFrame>
      <div className="text-center py-12">
        <Spinner className="mx-auto mb-4" />
        <p className="text-muted-foreground">{displayMessage}</p>
      </div>
    </DetailStateFrame>
  );
}

export function DetailPageNotFound({
  title,
  subtitle,
  backHref = '/job-search',
  backLabel,
}: DetailPageNotFoundProps): React.ReactNode {
  const t = useTranslations('pages.detailStates');
  const displayTitle = title ?? t('notFoundTitle');
  const displaySubtitle = subtitle ?? t('notFoundSubtitle');
  const displayBackLabel = backLabel ?? t('notFoundBack');
  return (
    <DetailStateFrame>
      <m.div {...staggerItem} className="bg-card border border-border rounded-lg p-8 text-center">
        <IconCircle icon={FileX} tone="neutral" className="mx-auto mb-6" />
        <h2 className="font-display text-2xl font-bold text-foreground mb-2">{displayTitle}</h2>
        <p className="text-muted-foreground mb-6">{displaySubtitle}</p>
        <Button asChild>
          <Link href={backHref}>
            <ArrowLeft className="size-4 mr-2" />
            {displayBackLabel}
          </Link>
        </Button>
      </m.div>
    </DetailStateFrame>
  );
}

export function DetailPageUnauthorized({
  isAuthenticated,
  backHref = '/job-search',
  backLabel,
}: DetailPageUnauthorizedProps): React.ReactNode {
  const t = useTranslations('pages.detailStates');
  const pathname = usePathname();
  const targetHref = isAuthenticated ? backHref : getAuthNavigationHref('/auth/login', { redirect: pathname });
  const displayBackLabel = backLabel ?? (isAuthenticated ? t('unauthorizedBack') : t('unauthorizedLogin'));
  return (
    <DetailStateFrame>
      <m.div {...staggerItem} className="bg-card border border-border rounded-lg p-8 text-center">
        <IconCircle icon={Lock} className="mx-auto mb-6" />
        <h2 className="font-display text-2xl font-bold text-foreground mb-2">{t('unauthorizedTitle')}</h2>
        <p className="text-muted-foreground mb-6">
          {isAuthenticated ? t('unauthorizedNoPermission') : t('unauthorizedNotLoggedIn')}
        </p>
        <Button asChild>
          <Link href={targetHref}>
            <ArrowLeft className="size-4 mr-2" />
            {displayBackLabel}
          </Link>
        </Button>
      </m.div>
    </DetailStateFrame>
  );
}
