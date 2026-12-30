import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** Marks a tool of the menu the person has already used. */
export function NavCompleted({ className }: { className?: string }): React.ReactElement {
  const t = useTranslations('dashboard.journey.status');
  return (
    <span className={cn('shrink-0 text-success', className)} title={t('completed')} data-testid="nav-completed">
      <Check className="size-4" aria-hidden="true" />
      <span className="sr-only">{t('completed')}</span>
    </span>
  );
}
