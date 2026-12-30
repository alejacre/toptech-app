import { cn } from '@/lib/utils';

interface ErrorAlertProps {
  message: string;
  className?: string;
  centered?: boolean;
}

/**
 * Shared error alert component for displaying error messages.
 */
export function ErrorAlert({ message, className, centered = false }: ErrorAlertProps): React.ReactNode {
  return (
    <div
      role="alert"
      className={cn(
        'bg-destructive/10 border border-destructive/30 rounded-lg p-3 md:p-4 text-destructive text-sm',
        centered && 'text-center',
        className,
      )}
    >
      {message}
    </div>
  );
}
