import { TableCell } from '@/components/ui/table';
import { share } from '@/lib/admin/stats-window';
import { cn } from '@/lib/utils';

/**
 * A count with its share of `of` on one line ("10 48%"), right-aligned. The
 * share is quieter, never wraps under the count (so stat tables keep one row
 * height on a 390px phone) and stays blank when there is no base and no count.
 */
export function CountShareCell({ value, of, className }: { value: number; of: number; className?: string }) {
  const ratio = share(value, of);
  return (
    <TableCell className={cn('whitespace-nowrap text-right tabular-nums', className)}>
      {value} {/* Always there, so the counts of a column line up whether or not a share shows. */}
      <span className="inline-block min-w-8 text-right text-2xs text-muted-foreground sm:text-xs">{ratio}</span>
    </TableCell>
  );
}
