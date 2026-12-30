'use client';

import { useLocale } from 'next-intl';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';

interface TrendBadgeProps {
  /** Week-over-week change as a whole percentage (12 = +12%). */
  change: number;
}

/** The week-over-week change; nothing when there is none. */
export function TrendBadge({ change }: TrendBadgeProps) {
  const locale = useLocale();
  if (change === 0) return null;
  const formatted = new Intl.NumberFormat(getIntlLocale(locale), {
    style: 'percent',
    signDisplay: 'exceptZero',
    maximumFractionDigits: 1,
  }).format(change / 100);

  const isPositive = change > 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs font-normal',
        isPositive ? 'text-success' : 'text-destructive',
      )}
    >
      {isPositive ? (
        <TrendingUp className="size-3" aria-hidden="true" />
      ) : (
        <TrendingDown className="size-3" aria-hidden="true" />
      )}
      {formatted}
    </span>
  );
}
