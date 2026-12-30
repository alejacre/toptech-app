'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

type ResultBlockProps = {
  title: string;
  children: React.ReactNode;
  /** Collapsible blocks render their title as a disclosure button. */
  collapsible?: boolean;
  defaultOpen?: boolean;
};

/**
 * One block of a tool's result page: a card with a heading. Collapsible
 * blocks keep their content mounted while closed, so what the reader opened
 * inside them (a section, a keyword sheet) survives a collapse.
 */
export function ResultBlock({
  title,
  children,
  collapsible = true,
  defaultOpen = false,
}: ResultBlockProps): React.ReactNode {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  const isOpen = !collapsible || open;

  return (
    <section className="rounded-lg border border-border bg-card">
      <h2 className="font-display text-lg md:text-xl font-bold text-foreground">
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => setOpen((prev) => !prev)}
            className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg p-4 text-left transition-colors hover:bg-secondary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-6"
          >
            <span>{title}</span>
            <ChevronDown
              aria-hidden="true"
              className={cn('size-5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
            />
          </button>
        ) : (
          <span className="block p-4 pb-0 sm:p-6 sm:pb-0">{title}</span>
        )}
      </h2>
      <div id={contentId} hidden={!isOpen} className={cn('px-4 pb-4 sm:px-6 sm:pb-6', !collapsible && 'pt-4 sm:pt-6')}>
        {children}
      </div>
    </section>
  );
}
