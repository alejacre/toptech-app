import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-normal transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        // The one filled primary action of a view: the turquoise accent.
        default: 'bg-accent text-accent-foreground shadow-sm hover:bg-accent/90',
        destructive: 'bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90',
        outline:
          'border border-border bg-background shadow-sm hover:bg-secondary hover:text-secondary-foreground focus-visible:bg-background',
        secondary: 'bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80',
        ghost: 'hover:bg-secondary hover:text-secondary-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      // Below md the min sizes keep every button a 44px touch target (WCAG 2.5.5)
      // without changing the denser desktop sizes.
      size: {
        xs: 'h-7 px-2.5 text-xs max-md:min-h-11 max-md:min-w-11',
        sm: 'h-8 px-3 text-xs max-md:min-h-11 max-md:min-w-11',
        default: 'h-9 px-4 py-2 max-md:min-h-11 max-md:min-w-11',
        lg: 'h-10 px-8 max-md:min-h-11 max-md:min-w-11',
        // Large standalone CTAs (landing, offer, diagnostic).
        xl: 'h-12 px-8 text-base max-md:min-h-11 max-md:min-w-11',
        'icon-sm': 'size-8 max-md:min-h-11 max-md:min-w-11',
        icon: 'size-9 max-md:min-h-11 max-md:min-w-11',
        'icon-lg': 'size-11',
        // Round call controls; pair with rounded-full.
        'icon-xl': 'size-14 [&_svg]:size-6',
        // The one big round control on a voice screen (record).
        record: 'size-20 rounded-full [&_svg]:size-8',
      },
    },
    // Inline text links keep their line height.
    compoundVariants: [{ variant: 'link', className: 'max-md:min-h-0 max-md:min-w-0' }],
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}

function Button({ className, variant, size, asChild = false, ref, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
}

export { Button, buttonVariants };
