'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { m } from 'framer-motion';
import { cn } from '@/lib/utils';

// Constants
const SELECTION_DELAY_MS = 350;

// Helper functions
function getOptionButtonClassName(active: string | null, advancing: boolean, value: string): string {
  const base =
    'relative px-3 py-2.5 rounded-lg border text-sm font-normal text-left transition-all duration-200 cursor-pointer';

  if (active === value) {
    return `${base} border-accent bg-accent/10 text-accent-link ring-1 ring-accent/30`;
  }

  if (advancing) {
    return `${base} border-muted/50 bg-muted/20 text-muted-foreground/50`;
  }

  return `${base} border-border bg-card hover:border-accent/50 hover:bg-accent/5 text-foreground`;
}

function getOptionCardClassName(active: string | null, advancing: boolean, value: string): string {
  const base = 'relative px-4 py-4 rounded-lg border text-left transition-all duration-200 cursor-pointer';

  if (active === value) {
    return `${base} border-accent bg-accent/10 ring-1 ring-accent/30`;
  }

  if (advancing) {
    return `${base} border-muted/50 bg-muted/20 text-muted-foreground/50`;
  }

  return `${base} border-border bg-card hover:border-accent/50 hover:bg-accent/5`;
}

function getOptionTextClassName(active: string | null, advancing: boolean, value: string): string {
  const base = 'text-sm font-normal';

  if (active === value) {
    return `${base} text-accent-link`;
  }

  if (advancing) {
    return `${base} text-muted-foreground/50`;
  }

  return `${base} text-foreground`;
}

interface OptionCardQuestionProps {
  question: string;
  options: Array<{ value: string; label: string; group?: string }>;
  grouped?: boolean;
  groupLabels?: Record<string, string>;
  onSelect: (value: string) => void;
  /** Committed answer from wizard state; highlighted when the user comes back to this question. */
  selectedValue?: string;
}

/**
 * Single-choice question rendered as cards. Selecting a card highlights it and
 * commits the value after a short delay so the user sees the feedback. The
 * committed answer is owned by the wizard (`selectedValue`); the component only
 * owns the transient "about to commit" selection:
 * - a second click inside the delay replaces the pending value (no lock-out),
 * - unmounting (Back, step change) cancels the pending commit,
 * - cards are never disabled, so revisiting a question allows changing it.
 */
export function OptionCardQuestion({
  question,
  options,
  grouped,
  groupLabels,
  onSelect,
  selectedValue,
}: OptionCardQuestionProps) {
  const [pending, setPending] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearPendingTimer, [clearPendingTimer]);

  const handleSelect = useCallback(
    (value: string) => {
      clearPendingTimer();
      setPending(value);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        onSelect(value);
      }, SELECTION_DELAY_MS);
    },
    [clearPendingTimer, onSelect],
  );

  const active = pending ?? selectedValue ?? null;
  const advancing = pending !== null;
  const hoverProps = advancing ? {} : { whileHover: { scale: 1.02 }, whileTap: { scale: 0.97 } };
  const cardHoverProps = advancing ? {} : { whileHover: { scale: 1.03 }, whileTap: { scale: 0.97 } };

  if (grouped && groupLabels) {
    const groups = new Map<string, typeof options>();
    for (const opt of options) {
      const g = opt.group ?? 'other';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(opt);
    }

    return (
      <div className="space-y-4">
        <h3 className="font-display text-lg font-bold text-foreground">{question}</h3>
        {Array.from(groups.entries()).map(([groupKey, groupOpts]) => (
          <div key={groupKey}>
            {groupLabels[groupKey] !== '' && (
              <p className="mb-2 text-xs text-muted-foreground">{groupLabels[groupKey] ?? groupKey}</p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {groupOpts.map((opt) => (
                <m.button
                  key={opt.value}
                  type="button"
                  aria-pressed={active === opt.value}
                  {...hoverProps}
                  onClick={() => handleSelect(opt.value)}
                  className={getOptionButtonClassName(active, advancing, opt.value)}
                >
                  <span className="block truncate">{opt.label}</span>
                  {active === opt.value && (
                    <m.div initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute top-1.5 right-1.5">
                      <Check className="size-3.5 text-accent-link" />
                    </m.div>
                  )}
                </m.button>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h3 className="font-display text-lg font-bold text-foreground">{question}</h3>
      <div className={cn('grid gap-3', options.length <= 4 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3')}>
        {options.map((opt) => (
          <m.button
            key={opt.value}
            type="button"
            aria-pressed={active === opt.value}
            {...cardHoverProps}
            onClick={() => handleSelect(opt.value)}
            className={getOptionCardClassName(active, advancing, opt.value)}
          >
            <span className={getOptionTextClassName(active, advancing, opt.value)}>{opt.label}</span>
            {active === opt.value && (
              <m.div initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute top-2 right-2">
                <Check className="size-4 text-accent-link" />
              </m.div>
            )}
          </m.button>
        ))}
      </div>
    </div>
  );
}
