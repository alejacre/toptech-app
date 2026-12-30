'use client';

import * as React from 'react';
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import { useReturnFocus } from '@/hooks/use-return-focus';

const Sheet = SheetPrimitive.Root;

const SheetTrigger = SheetPrimitive.Trigger;

const SheetPortal = SheetPrimitive.Portal;

function SheetOverlay({
  className,
  ref,
  ...props
}: React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay> & {
  ref?: React.Ref<React.ElementRef<typeof SheetPrimitive.Overlay>>;
}) {
  return (
    <SheetPrimitive.Overlay
      className={cn(
        'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:duration-200 data-[state=open]:duration-300',
        className,
      )}
      {...props}
      ref={ref}
    />
  );
}

// Notch and home-indicator insets are reserved with transparent borders: the
// sheet background still paints under them (and the close button, positioned
// inside the border, clears them), whatever padding each sheet sets.
const SAFE_TOP = 'border-t-[length:env(safe-area-inset-top)] border-t-transparent';
const SAFE_BOTTOM = 'border-b-[length:env(safe-area-inset-bottom)] border-b-transparent';

const sheetVariants = cva(
  'fixed z-50 gap-4 overscroll-contain bg-background p-6 shadow-lg transition-all ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=open]:duration-300',
  {
    variants: {
      side: {
        top: `inset-x-0 top-0 border-b ${SAFE_TOP} data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top`,
        bottom: `inset-x-0 bottom-0 border-t ${SAFE_BOTTOM} data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom`,
        left: `inset-y-0 left-0 h-full w-3/4 border-r ${SAFE_TOP} ${SAFE_BOTTOM} data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm`,
        right: `inset-y-0 right-0 h-full w-3/4 border-l ${SAFE_TOP} ${SAFE_BOTTOM} data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm`,
      },
    },
    defaultVariants: {
      side: 'right',
    },
  },
);

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>, VariantProps<typeof sheetVariants> {
  ref?: React.Ref<React.ElementRef<typeof SheetPrimitive.Content>>;
  /** Where focus returns on close when the element that opened the sheet is gone. */
  returnFocusFallback?: () => HTMLElement | null;
}

function SheetContent({
  side = 'right',
  className,
  children,
  ref,
  onOpenAutoFocus,
  onCloseAutoFocus,
  returnFocusFallback,
  ...props
}: SheetContentProps) {
  const t = useTranslations('common.aria');
  const returnFocus = useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus, fallback: returnFocusFallback });
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        ref={ref}
        aria-describedby={undefined}
        className={cn(sheetVariants({ side }), className)}
        {...returnFocus}
        {...props}
      >
        {children}
        <SheetPrimitive.Close className="absolute right-2.5 top-2.5 flex size-11 items-center justify-center rounded-lg opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-secondary sm:right-3.5 sm:top-3.5 sm:size-9">
          <X className="size-4" />
          <span className="sr-only">{t('close')}</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-2 text-center sm:text-left', className)} {...props} />
);

function SheetTitle({
  className,
  ref,
  ...props
}: React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title> & {
  ref?: React.Ref<React.ElementRef<typeof SheetPrimitive.Title>>;
}) {
  return <SheetPrimitive.Title ref={ref} className={cn('text-lg font-bold text-foreground', className)} {...props} />;
}

export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle };
