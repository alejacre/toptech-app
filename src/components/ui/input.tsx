import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** Shared look of text fields (Input, NativeSelect, Textarea). */
const fieldVariants = cva(
  'flex w-full rounded-lg border text-foreground transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'border-muted-foreground/70 bg-background focus-visible:border-ring',
        ghost: 'border-border bg-secondary',
      },
      // `sm` is the dense admin field. Its type stays 16px below md so iOS
      // does not zoom into the page on focus.
      size: {
        default: 'px-4 py-3 text-base',
        sm: 'px-3 py-2 text-base md:text-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

type FieldVariant = NonNullable<VariantProps<typeof fieldVariants>['variant']>;
type FieldSize = NonNullable<VariantProps<typeof fieldVariants>['size']>;

/**
 * Height of single-line fields (Input, NativeSelect). `sm` matches the
 * default Button (36px) and, like every Button, grows to a 44px touch target
 * below md, so a field and the button next to it stay the same height.
 */
const SINGLE_LINE_HEIGHT: Record<FieldSize, string> = {
  default: '',
  sm: 'h-9 max-md:h-11',
};

interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  variant?: FieldVariant;
  size?: FieldSize;
  ref?: React.Ref<HTMLInputElement>;
}

function Input({ className, type, variant, size = 'default', ref, ...props }: InputProps) {
  return (
    <input
      type={type}
      className={cn(
        fieldVariants({ variant, size }),
        SINGLE_LINE_HEIGHT[size],
        'file:border-0 file:bg-transparent file:text-sm file:font-normal',
        className,
      )}
      ref={ref}
      {...props}
    />
  );
}

export { Input, fieldVariants, SINGLE_LINE_HEIGHT, type FieldVariant, type FieldSize };
