import { cn } from '@/lib/utils';

/** Heading of the profile page cards; `subtitle` only when the person needs it to act or to consent. */
export function ProfileCardHeader({
  title,
  subtitle,
  className,
}: {
  title: string;
  subtitle?: string;
  className?: string;
}): React.ReactElement {
  return (
    <div className={cn('min-w-0', className)}>
      <h2 className="font-display text-xl font-bold text-foreground">{title}</h2>
      {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
    </div>
  );
}
