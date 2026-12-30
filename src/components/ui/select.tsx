import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fieldVariants, SINGLE_LINE_HEIGHT, type FieldSize, type FieldVariant } from '@/components/ui/input';

interface NativeSelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  variant?: FieldVariant;
  size?: FieldSize;
  ref?: React.Ref<HTMLSelectElement>;
  /** Merged into the chevron, for selects that restyle the field (e.g. the admin status pill). */
  chevronClassName?: string;
  /** Merged into the positioning wrapper; a select narrower than its container needs `w-fit` so the chevron stays inside it. */
  wrapperClassName?: string;
}

/** Native `<select>` with the same field look as Input and Textarea. */
function NativeSelect({
  className,
  variant,
  size = 'default',
  ref,
  chevronClassName,
  wrapperClassName,
  children,
  ...props
}: NativeSelectProps) {
  return (
    <div className={cn('relative', wrapperClassName)}>
      <select
        className={cn(
          fieldVariants({ variant, size }),
          SINGLE_LINE_HEIGHT[size],
          'appearance-none cursor-pointer',
          size === 'sm' ? 'pr-9' : 'pr-10',
          className,
        )}
        ref={ref}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className={cn(
          'pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground',
          chevronClassName,
        )}
        aria-hidden="true"
      />
    </div>
  );
}

export { NativeSelect };
