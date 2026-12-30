'use client';

import { useRef } from 'react';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
}

interface SegmentedControlProps<T extends string | number> {
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  'aria-label': string;
  /**
   * `segmented` (default): one pill with joined options, for a period or a
   * view switch in a panel header. `chips`: separate pills that wrap, for a
   * choice inside a form such as a link's source.
   */
  variant?: 'segmented' | 'chips';
  className?: string;
}

const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown']);
const PREVIOUS_KEYS = new Set(['ArrowLeft', 'ArrowUp']);

/**
 * One-click choice among a few options (admin periods and filters): a radio
 * group with a single tab stop where the arrow keys, Home and End move the
 * selection. Options are 44px tall on phones and compact from `sm`.
 */
export function SegmentedControl<T extends string | number>({
  value,
  onChange,
  options,
  'aria-label': ariaLabel,
  variant = 'segmented',
  className,
}: SegmentedControlProps<T>): React.ReactNode {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = options.findIndex((option) => option.value === value);

  const select = (index: number) => {
    const option = options[index];
    refs.current[index]?.focus();
    if (option.value !== value) onChange(option.value);
  };

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    const last = options.length - 1;
    let next: number | null = null;
    if (NEXT_KEYS.has(event.key)) next = index === last ? 0 : index + 1;
    else if (PREVIOUS_KEYS.has(event.key)) next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    select(next);
  };

  const chips = variant === 'chips';

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        chips ? 'flex flex-wrap gap-2' : 'inline-flex rounded-full border border-border bg-background p-0.5',
        className,
      )}
    >
      {options.map((option, index) => {
        const checked = index === selectedIndex;
        return (
          <button
            key={String(option.value)}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            // Roving tab stop: the checked option, or the first when none is.
            tabIndex={checked || (selectedIndex === -1 && index === 0) ? 0 : -1}
            onClick={() => select(index)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              'inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
              chips
                ? cn(
                    'border sm:min-h-8',
                    checked
                      ? 'border-accent bg-accent/15 text-foreground'
                      : 'border-border bg-background text-foreground hover:border-accent/50',
                  )
                : cn(
                    'sm:min-h-7',
                    // Selection takes the accent tint of the chips, not a dark fill that outshouts the panel.
                    checked
                      ? 'bg-accent/15 text-foreground ring-1 ring-inset ring-accent/60'
                      : 'text-muted-foreground hover:text-foreground',
                  ),
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
