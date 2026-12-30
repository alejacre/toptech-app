import { useId } from 'react';
import { InfoTip } from '@/components/ui/info-tip';
import { cn } from '@/lib/utils';

interface AdminPanelProps {
  title: React.ReactNode;
  /** How to read the panel, in a tooltip next to the title. */
  info?: string;
  /**
   * Right slot of the header: a `SegmentedControl` for the period, or the
   * panel's one action. Wraps under the title on narrow screens.
   */
  actions?: React.ReactNode;
  /** `false` for a full-bleed body such as a table that sets its own cell padding. */
  padded?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * The one card shell of admin dashboard sections: a header strip with the
 * section title (same size and weight everywhere) and optional actions, then
 * the body with uniform padding.
 */
export function AdminPanel({
  title,
  info,
  actions,
  padded = true,
  className,
  children,
}: AdminPanelProps): React.ReactNode {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={cn('rounded-lg border border-border bg-card', className)}>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 id={titleId} className="font-display text-base font-bold text-foreground">
            {title}
          </h2>
          {info && <InfoTip text={info} />}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className={cn(padded && 'p-4')}>{children}</div>
    </section>
  );
}

/** Body of a panel whose data is on its way; holds the space so the page does not jump. */
export function AdminPanelSkeleton({ label }: { label: string }): React.ReactNode {
  return (
    <div role="status" aria-label={label} className="p-4">
      <div aria-hidden="true" className="h-28 animate-pulse rounded-md bg-muted/60 motion-reduce:animate-none" />
    </div>
  );
}
