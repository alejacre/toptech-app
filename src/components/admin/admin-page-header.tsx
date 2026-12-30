import { cn } from '@/lib/utils';

interface AdminPageHeaderProps {
  /** The page's sidebar label, so the header and the navigation match. */
  title: React.ReactNode;
  /** Only a fact the title does not say, e.g. an unusual status. */
  description?: React.ReactNode;
  /** Rendered at the end of the header row, e.g. a primary action. */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Title block shared by every admin page. The actions sit at the end of the
 * title row on every width and only wrap under it when they do not fit.
 */
export function AdminPageHeader({ title, description, actions, className }: AdminPageHeaderProps): React.ReactNode {
  return (
    <header className={cn('mb-6', actions && 'flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-extrabold text-foreground">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
