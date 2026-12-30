import { cn } from '@/lib/utils';

interface PageHeaderProps {
  title: string;
  /** Line under the title (plain text or rich content such as a date). */
  subtitle?: React.ReactNode;
  /** `lg` is the marketing variant: bigger title and subtitle. */
  size?: 'default' | 'lg';
  className?: string;
}

/** Centered h1 + subtitle that opens the public pages. */
export function PageHeader({ title, subtitle, size = 'default', className }: PageHeaderProps): React.ReactElement {
  const isLarge = size === 'lg';
  return (
    <div className={cn('text-center', className)}>
      <h1
        className={cn(
          'font-display font-extrabold tracking-tight text-foreground mb-3',
          isLarge ? 'text-[clamp(1.75rem,5vw,3rem)]' : 'text-[clamp(1.75rem,5vw,2.5rem)]',
        )}
      >
        {title}
      </h1>
      {subtitle && <p className={cn('text-muted-foreground', isLarge && 'text-lg')}>{subtitle}</p>}
    </div>
  );
}
