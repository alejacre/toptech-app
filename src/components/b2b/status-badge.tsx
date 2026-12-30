import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

/** A status: a tinted badge when someone has to act on it (warning, danger), plain text otherwise. */
export function B2BStatusBadge({
  label,
  tone = 'neutral',
  className,
}: {
  label: string;
  tone?: StatusColorKey;
  className?: string;
}) {
  if (tone !== 'warning' && tone !== 'danger') {
    return <span className={cn('text-sm text-muted-foreground', className)}>{label}</span>;
  }
  const colors = STATUS_COLORS[tone];

  return (
    <span
      className={cn(
        'inline-flex min-h-6 items-center rounded-lg px-2 py-0.5 text-xs font-normal',
        colors.bgSubtle,
        colors.text,
        className,
      )}
    >
      {label}
    </span>
  );
}

export function getStatusTone(status: string): StatusColorKey {
  switch (status) {
    case 'active':
      return 'success';
    case 'invited':
    case 'draft':
    case 'suspended':
      return 'warning';
    case 'completed':
      return 'accent';
    case 'expired':
      return 'danger';
    default:
      return 'neutral';
  }
}
