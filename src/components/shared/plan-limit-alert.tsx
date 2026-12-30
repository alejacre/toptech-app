'use client';

import { Crown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Shown when an AI tool route refuses with `code: 'plan_limit'` (see
 * `isPlanLimitError`): says the plan has no uses left and links to /pricing,
 * since retrying would only fail again.
 */
export function PlanLimitAlert({ className }: { className?: string }) {
  const t = useTranslations('errors.planLimit');
  return (
    <div
      role="alert"
      className={cn('space-y-2 rounded-lg border border-accent/30 bg-accent/10 p-4 text-sm text-foreground', className)}
    >
      <p className="font-bold">{t('title')}</p>
      <p className="text-muted-foreground">{t('message')}</p>
      <Button asChild size="sm">
        <Link href="/pricing">
          <Crown aria-hidden className="mr-1.5 size-4" />
          {t('cta')}
        </Link>
      </Button>
    </div>
  );
}
