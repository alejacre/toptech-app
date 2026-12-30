'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { SegmentedControl, type SegmentedOption } from './segmented-control';

/** Up to this many options wrap as chips on every screen; more get a sheet on phones. */
const MAX_WRAPPED_OPTIONS = 5;

interface ChipFilterProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  'aria-label': string;
  /** Heading of the phone sheet that lists every option. */
  sheetTitle: string;
  /** The options shown in the phone row when there are too many to wrap (the first three by default). */
  quickValues?: readonly T[];
}

/**
 * An admin filter row in the SegmentedControl chip style. Up to
 * five options wrap everywhere; with more, a phone shows the quick ones (plus
 * the selected one) and a "Filtrar" sheet with every option, and from 640px
 * the full row wraps.
 */
export function ChipFilter<T extends string>({
  value,
  onChange,
  options,
  'aria-label': ariaLabel,
  sheetTitle,
  quickValues,
}: ChipFilterProps<T>): React.ReactNode {
  const t = useTranslations('common.filterBar');
  const [open, setOpen] = useState(false);
  // null until hydrated: CSS picks the layout until then.
  const wide = useMediaQuery('(min-width: 640px)');

  const all = (
    <SegmentedControl variant="chips" aria-label={ariaLabel} options={options} value={value} onChange={onChange} />
  );
  if (options.length <= MAX_WRAPPED_OPTIONS || wide === true) return all;

  const quick = quickValues ?? options.slice(0, 3).map((option) => option.value);
  const phoneOptions = options.filter((option) => quick.includes(option.value) || option.value === value);
  const phone = (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        variant="chips"
        aria-label={ariaLabel}
        options={phoneOptions}
        value={value}
        onChange={onChange}
      />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="outline" size="sm" className="rounded-full">
            <SlidersHorizontal aria-hidden="true" />
            {t('trigger')}
          </Button>
        </SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-lg px-4 pb-4 pt-5">
          <SheetHeader>
            <SheetTitle className="pr-12 text-left">{sheetTitle}</SheetTitle>
          </SheetHeader>
          <SegmentedControl
            variant="chips"
            aria-label={ariaLabel}
            options={options}
            value={value}
            onChange={(next) => {
              onChange(next);
              setOpen(false);
            }}
            className="mt-4"
          />
        </SheetContent>
      </Sheet>
    </div>
  );
  if (wide === false) return phone;

  return (
    <>
      <div className="sm:hidden">{phone}</div>
      <div className="hidden sm:block">{all}</div>
    </>
  );
}
