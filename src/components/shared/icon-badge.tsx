import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';

interface IconBadgeProps {
  icon: LucideIcon;
  colorKey: StatusColorKey;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

// Fixed square boxes so every tile of a role lines up whatever the glyph:
// sm 32px (settings rows), md 40px (card and banner headers), lg 48px (pickers).
const sizeClasses = {
  sm: { container: 'size-8', icon: 'size-4' },
  md: { container: 'size-10', icon: 'size-5' },
  lg: { container: 'size-12', icon: 'size-6' },
} as const;

/**
 * Rounded-square tinted tile that leads a card, banner or settings row. The one
 * treatment for that role: never a solid accent square or a bare tinted div.
 * The glyph is decorative (the title beside it carries the meaning).
 */
export function IconBadge({ icon: Icon, colorKey, size = 'md', className }: IconBadgeProps): React.ReactNode {
  const colors = STATUS_COLORS[colorKey];
  const { container, icon } = sizeClasses[size];

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center rounded-lg border',
        container,
        colors.bgSubtle,
        colors.border,
        className,
      )}
    >
      <Icon className={cn(icon, colors.text)} aria-hidden="true" />
    </div>
  );
}
