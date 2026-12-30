'use client';

import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { useMediaQuery } from '@/hooks/use-media-query';

/** Below Tailwind's `sm` the fields move into the bottom sheet. */
const PHONE_QUERY = '(width < 40rem)';

interface FilterFieldsProps {
  /** Heading of the sheet, e.g. "Filtrar leads". */
  sheetTitle: string;
  /** How many filters differ from their default; shown on the phone trigger. */
  activeCount: number;
  /** Rows the current filters return, for the sheet's results button. */
  resultCount: number;
  /** Resets every filter; the phone row offers it while a filter is active. */
  onClear: () => void;
  /** Classes of the row shown from 640px (e.g. a grid). */
  className?: string;
  /** The filter fields (selects, inputs), each with its own label. */
  children: React.ReactNode;
}

/**
 * The FilterBar pattern for several filter fields: from `sm` up the fields
 * sit in one row; on phones a "Filtrar" button with the number of active
 * filters opens them in a bottom sheet, so they never stack down the page.
 * Each field (and its id) exists once: before hydration both layouts are in the
 * markup and CSS shows the right one (the sheet is closed, so the fields sit
 * only in the wide row); after it only the current viewport's layout renders.
 */
export function FilterFields({
  sheetTitle,
  activeCount,
  resultCount,
  onClear,
  className,
  children,
}: FilterFieldsProps) {
  const t = useTranslations('common.filterBar');
  const [open, setOpen] = useState(false);
  // null until hydrated: both layouts render and CSS decides the first paint.
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The sheet only exists on phones; rotating back must not reopen it.
  useAdjustOnChange(() => {
    if (isPhone === false) setOpen(false);
  }, [isPhone]);

  return (
    <div className="mb-4">
      {isPhone !== false && (
        <div data-testid="filter-fields-compact" className="flex items-center justify-between gap-2 sm:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" className="gap-1.5">
                <SlidersHorizontal aria-hidden />
                {t('trigger')}
                {/* The space keeps "Filtrar 2" apart for screen readers; flex drops it visually. */}
                {activeCount > 0 && (
                  <>
                    {' '}
                    <span className="font-bold">{activeCount}</span>
                  </>
                )}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-lg px-4 pb-4 pt-5">
              <SheetHeader>
                <SheetTitle className="pr-12 text-left">{sheetTitle}</SheetTitle>
              </SheetHeader>
              <div className="mt-4 flex flex-col gap-3">{children}</div>
              <Button className="mt-4 w-full" onClick={() => setOpen(false)}>
                {t('showResults', { count: resultCount })}
              </Button>
            </SheetContent>
          </Sheet>
          {activeCount > 0 && (
            <Button variant="ghost" onClick={onClear} className="text-accent-link">
              {t('clearAll')}
            </Button>
          )}
        </div>
      )}

      {isPhone !== true && (
        <div data-testid="filter-fields-wide" className={cn('max-sm:hidden', className)}>
          {children}
        </div>
      )}
    </div>
  );
}
