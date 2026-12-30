import { ChevronRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

interface NextStepLinkProps {
  href: string;
  children: React.ReactNode;
  className?: string;
}

/** Row linking to the next tool; shared by the post-result suggestions. */
export function NextStepLink({ href, children, className }: NextStepLinkProps): React.ReactElement {
  return (
    <Link
      href={href}
      className={cn(
        'flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm text-foreground transition-colors hover:border-accent/50',
        className,
      )}
    >
      {children}
      <ChevronRight className="size-4 shrink-0 text-accent-link" aria-hidden="true" />
    </Link>
  );
}
