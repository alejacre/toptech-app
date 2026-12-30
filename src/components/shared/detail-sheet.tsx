'use client';

import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

type DetailSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
  /** Extra classes for the sheet, e.g. a max width so a wide screen keeps a readable column. */
  className?: string;
  /** The control that takes the focus on open, when it is not the first one. */
  initialFocus?: React.RefObject<HTMLElement | null>;
};

export function DetailSheet({ open, onOpenChange, title, children, className, initialFocus }: DetailSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className={cn('max-h-[85dvh] overflow-y-auto rounded-lg', className)}
        onOpenAutoFocus={(event) => {
          if (!initialFocus?.current) return;
          event.preventDefault();
          initialFocus.current.focus();
        }}
      >
        <SheetTitle className="mb-4">{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
