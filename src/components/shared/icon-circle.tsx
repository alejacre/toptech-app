import type { LucideIcon } from 'lucide-react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const iconCircleVariants = cva('flex shrink-0 items-center justify-center rounded-full border', {
  variants: {
    tone: {
      accent: 'border-accent/30 bg-accent/10 text-accent-link',
      success: 'border-success/30 bg-success/10 text-success',
      danger: 'border-destructive/30 bg-destructive/10 text-destructive',
      neutral: 'border-border bg-muted text-muted-foreground',
    },
    size: {
      sm: 'size-12 [&_svg]:size-6',
      md: 'size-14 [&_svg]:size-6',
      lg: 'size-16 [&_svg]:size-8',
    },
  },
  defaultVariants: {
    tone: 'accent',
    size: 'lg',
  },
});

interface IconCircleProps extends VariantProps<typeof iconCircleVariants> {
  /** Rendered with the tone colour; pass `children` instead for a custom glyph (e.g. a spinner). */
  icon?: LucideIcon;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Round, tinted icon holder that heads state cards (auth gates, confirmations,
 * errors, empty states). Accent is decorative; the status tones carry meaning.
 * The glyph is decorative too (the heading beside it names the state), so it
 * stays hidden from screen readers, and buttons in the same card stay text-only.
 */
export function IconCircle({ icon: Icon, tone, size, className, children }: IconCircleProps): React.ReactElement {
  return (
    <div className={cn(iconCircleVariants({ tone, size }), className)}>
      {Icon ? <Icon aria-hidden="true" /> : children}
    </div>
  );
}
