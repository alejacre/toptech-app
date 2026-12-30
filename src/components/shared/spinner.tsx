'use client';

import { cva, type VariantProps } from 'class-variance-authority';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const spinnerVariants = cva('animate-spin rounded-full border-2', {
  variants: {
    size: {
      sm: 'size-4',
      md: 'size-6',
      lg: 'size-8',
    },
    /** `onAccent`: inside a solid accent button, spin in the dark accent foreground. */
    tone: {
      // border-t-transparent must follow the colour: tailwind-merge drops it otherwise
      accent: 'border-accent border-t-transparent',
      onAccent: 'border-accent-foreground border-t-transparent',
    },
  },
  defaultVariants: {
    size: 'lg',
    tone: 'accent',
  },
});

interface SpinnerProps extends VariantProps<typeof spinnerVariants> {
  className?: string;
  /** What is loading, read by screen readers; defaults to "Cargando...". */
  label?: string;
  /** Inside an element that already announces the state (its own role="status"): stay silent. */
  decorative?: boolean;
}

/** Accent ring spinner for loading states that have no layout-shaped skeleton; announced as a status. */
export function Spinner({ size, tone, className, label, decorative = false }: SpinnerProps): React.ReactElement {
  const t = useTranslations('common.loading');
  const classes = cn(spinnerVariants({ size, tone }), className);
  if (decorative) return <div aria-hidden="true" className={classes} />;
  return <div role="status" aria-label={label ?? t('default')} className={classes} />;
}

/** Loading state centered in a page section, e.g. while a lazy panel loads. */
export function SectionSpinner(): React.ReactElement {
  return (
    <div className="flex items-center justify-center py-12">
      <Spinner />
    </div>
  );
}

/** Whole-screen loading state, e.g. while the session or the URL's search params resolve. */
export function FullPageSpinner(): React.ReactElement {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <Spinner />
    </div>
  );
}
