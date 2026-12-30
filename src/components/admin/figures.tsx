'use client';

import { useLocale } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';

interface Figure {
  label: string;
  value: number | string;
  /** Short note after the label: a trend, a share. */
  note?: React.ReactNode;
  /** Page behind the number; makes the figure a link. */
  href?: string;
  /** Background class of the square that keys this figure to a chart series. */
  swatch?: string;
}

interface FiguresProps {
  items: readonly Figure[];
  'aria-label': string;
  className?: string;
}

/** A row of plain numbers with their labels: no tiles, borders or icons. Numbers are formatted for the locale. */
export function Figures({ items, 'aria-label': ariaLabel, className }: FiguresProps): React.ReactNode {
  const locale = useLocale();
  const format = new Intl.NumberFormat(getIntlLocale(locale)).format;

  return (
    <ul
      aria-label={ariaLabel}
      className={cn('grid grid-cols-2 gap-x-6 gap-y-4 sm:flex sm:flex-wrap sm:gap-x-12', className)}
    >
      {items.map(({ label, value, note, href, swatch }) => {
        const content = (
          <>
            <span className="block font-display text-xl font-bold tabular-nums text-foreground">
              {typeof value === 'number' ? format(value) : value}
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              {swatch && <span aria-hidden="true" className={cn('size-2 shrink-0', swatch)} />}
              <span
                className={cn(href && 'underline decoration-border underline-offset-4 group-hover:decoration-current')}
              >
                {label}
              </span>
              {note}
            </span>
          </>
        );
        return (
          <li key={label} className="min-w-0">
            {href ? (
              <Link
                href={href}
                className="group block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {content}
              </Link>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ul>
  );
}
