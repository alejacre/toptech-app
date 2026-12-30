'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface EnterpriseBannerProps {
  className?: string;
}

export function EnterpriseBanner({ className }: EnterpriseBannerProps) {
  const t = useTranslations('pages.pricing.enterprise');

  return (
    <div
      className={cn(
        'flex flex-col md:flex-row md:items-center justify-between gap-6 rounded-lg border border-border bg-muted/50 px-5 sm:px-8 py-6',
        className,
      )}
    >
      <div>
        <p className="font-display font-bold text-foreground">{t('label')}</p>
        <p className="text-sm text-muted-foreground">{t('description')}</p>
      </div>
      <Button asChild variant="outline" className="shrink-0 min-h-11 w-full md:w-auto">
        <Link href="/enterprise">{t('cta')}</Link>
      </Button>
    </div>
  );
}
