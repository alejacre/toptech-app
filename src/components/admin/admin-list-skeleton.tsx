import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const BLOCK = 'rounded-md bg-muted animate-pulse motion-reduce:animate-none';

/** Widths cycle so the placeholder rows read as text of different lengths, not a grid of bars. */
const WIDTHS = ['w-56', 'w-40', 'w-64', 'w-48', 'w-36', 'w-52'] as const;

interface AdminListSkeletonProps {
  /** Placeholder rows; about one screen of the real list. */
  rows?: number;
  /** What is loading, read by screen readers; defaults to the shared "Cargando...". */
  label?: string;
  className?: string;
}

/**
 * Loading state of an admin list or table: the same card, a header hairline
 * and 52px rows (the `TableCell` rhythm), so the page keeps its shape while
 * the data arrives instead of showing a lone spinner.
 */
export function AdminListSkeleton({ rows = 8, label, className }: AdminListSkeletonProps): React.ReactNode {
  const t = useTranslations('common.loading');
  return (
    <div
      role="status"
      aria-label={label ?? t('default')}
      className={cn('overflow-hidden rounded-lg border border-border bg-card', className)}
    >
      <div aria-hidden="true" className="flex h-10 items-center border-b border-border px-3">
        <div className={cn(BLOCK, 'h-3 w-20')} />
      </div>
      <ul aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <li
            key={index}
            data-skeleton-row=""
            className="flex h-13 items-center justify-between gap-4 border-b border-border px-3 last:border-0"
          >
            <div className={cn(BLOCK, 'h-3.5 max-w-[60%]', WIDTHS[index % WIDTHS.length])} />
            <div className={cn(BLOCK, 'h-3 w-12 shrink-0')} />
          </li>
        ))}
      </ul>
    </div>
  );
}
