import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconCircle } from './icon-circle';

interface EmptyStateProps {
  icon: LucideIcon;
  /** One line that says what is missing. */
  message: string;
  /** At most one outline action (a `Button variant="outline"` or a link styled with `buttonVariants`). */
  action?: React.ReactNode;
  className?: string;
}

/**
 * Design-system empty state: an accent `IconCircle`, one line and one outline
 * action. The glyph lives in the circle, so the action stays text-only.
 */
export function EmptyState({ icon, message, action, className }: EmptyStateProps): React.ReactElement {
  return (
    <div className={cn('flex flex-col items-center gap-4 px-4 py-10 text-center', className)}>
      <IconCircle icon={icon} size="sm" />
      <p className="text-sm text-muted-foreground">{message}</p>
      {action}
    </div>
  );
}
