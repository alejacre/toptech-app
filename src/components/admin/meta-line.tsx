import { cn } from '@/lib/utils';

/** Secondary facts of a row, set apart by space; empty ones are skipped. */
export function MetaLine({ items, className }: { items: readonly React.ReactNode[]; className?: string }) {
  return (
    <p className={cn('flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground', className)}>
      {items.map((item, index) =>
        item === null || item === undefined || item === false || item === '' ? null : (
          <span key={index} className="min-w-0 wrap-anywhere">
            {item}
          </span>
        ),
      )}
    </p>
  );
}
