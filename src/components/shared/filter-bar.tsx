'use client';

import { useId, useState } from 'react';
import { Check, SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { FilterTabs, type FilterTabItem } from '@/components/shared/filter-tabs';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

interface FilterBarProps {
  items: FilterTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  /** The few options (at most 3) that fit one row at 320px; the sheet lists them all. */
  quickIds: readonly string[];
  /** Heading of the sheet, e.g. "Filtrar candidaturas". */
  sheetTitle: string;
  /** Where "clear filter" goes back to; defaults to the first item. */
  defaultId?: string;
  featureKey?: FeatureKey;
  size?: 'sm' | 'default';
  className?: string;
  /** Classes for the full row shown from 640px (e.g. centring it). */
  wideClassName?: string;
}

/**
 * Filters that never scroll sideways. Phones get the quick options plus a
 * "Filtrar" button that opens a bottom sheet with every option; from `sm`
 * up the full row of chips wraps instead of scrolling.
 */
export function FilterBar({
  items,
  activeId,
  onChange,
  quickIds,
  sheetTitle,
  defaultId = items[0]?.id,
  featureKey,
  size = 'default',
  className,
  wideClassName,
}: FilterBarProps) {
  const t = useTranslations('common.filterBar');
  const tAria = useTranslations('common.aria');
  const radioName = useId();
  const [open, setOpen] = useState(false);
  const [pendingId, setPendingId] = useState(activeId);

  const quickItems = quickIds.flatMap((id) => items.find((item) => item.id === id) ?? []);
  const activeItem = items.find((item) => item.id === activeId);
  const activeInSheetOnly = activeItem !== undefined && !quickIds.includes(activeId);
  const pendingCount = items.find((item) => item.id === pendingId)?.count ?? 0;

  function handleOpenChange(next: boolean) {
    if (next) setPendingId(activeId);
    setOpen(next);
  }

  function apply() {
    if (pendingId !== activeId) onChange(pendingId);
    setOpen(false);
  }

  return (
    <div className={className}>
      <div data-testid="filter-bar-compact" className="sm:hidden">
        <div className="flex items-stretch gap-1">
          <div role="tablist" aria-label={tAria('filterOptions')} className="flex min-w-0 flex-1 gap-1">
            {quickItems.map((item) => {
              const isActive = item.id === activeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onChange(item.id)}
                  className={cn(
                    'inline-flex min-h-11 min-w-0 flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 text-xs font-normal transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive ? 'bg-accent text-accent-foreground' : 'bg-secondary text-muted-foreground',
                  )}
                >
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <Sheet open={open} onOpenChange={handleOpenChange}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={cn(
                  'min-h-11 flex-shrink-0 gap-1.5',
                  activeInSheetOnly
                    ? 'bg-accent text-accent-foreground hover:bg-accent/90 hover:text-accent-foreground'
                    : 'bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground',
                )}
              >
                <SlidersHorizontal className="size-4" aria-hidden />
                <span className="sr-only min-[360px]:not-sr-only">{t('trigger')}</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-lg px-4 pb-4 pt-5">
              <SheetHeader>
                <SheetTitle className="pr-12 text-left">{sheetTitle}</SheetTitle>
              </SheetHeader>
              <fieldset className="mt-4">
                <legend className="sr-only">{sheetTitle}</legend>
                <div className="flex flex-col gap-1">
                  {items.map((item) => {
                    const isPending = item.id === pendingId;
                    return (
                      <label
                        key={item.id}
                        className={cn(
                          'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                          isPending ? 'bg-accent/10 text-foreground' : 'text-muted-foreground hover:bg-muted',
                        )}
                      >
                        <input
                          type="radio"
                          name={radioName}
                          value={item.id}
                          checked={isPending}
                          onChange={() => setPendingId(item.id)}
                          className="sr-only"
                        />
                        {item.icon && <span className="flex-shrink-0">{item.icon}</span>}
                        <span className="flex-1">{item.label}</span>
                        <Check
                          className={cn('size-4 flex-shrink-0 text-accent-link', !isPending && 'invisible')}
                          aria-hidden
                        />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <Button className="mt-4 min-h-11 w-full" onClick={apply}>
                {t('showResults', { count: pendingCount })}
              </Button>
            </SheetContent>
          </Sheet>
        </div>

        {activeInSheetOnly && (
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">{t('current', { label: activeItem.label })}</span>
            {defaultId !== undefined && (
              <button
                type="button"
                onClick={() => onChange(defaultId)}
                className="min-h-11 flex-shrink-0 px-2 text-accent-link underline underline-offset-2"
              >
                {t('clear')}
              </button>
            )}
          </div>
        )}
      </div>

      <div data-testid="filter-bar-wide" className="hidden sm:block">
        <FilterTabs
          items={items}
          activeId={activeId}
          onChange={onChange}
          featureKey={featureKey}
          size={size}
          className={wideClassName}
        />
      </div>
    </div>
  );
}
