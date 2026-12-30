'use client';

import { m } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getStaggerProps } from '@/lib/constants/animations';

interface ExpandableCardProps {
  expanded: boolean;
  onToggle: () => void;
  /** Content of the always-visible header row. */
  header: React.ReactNode;
  children: React.ReactNode;
  /** Position in the list, for the entrance stagger. Omit to render without it. */
  staggerIndex?: number;
}

/** Result row that expands in place (sections, quick wins); its list draws the dividers. */
export function ExpandableCard({
  expanded,
  onToggle,
  header,
  children,
  staggerIndex,
}: ExpandableCardProps): React.ReactNode {
  return (
    <m.div {...(staggerIndex !== undefined ? getStaggerProps(staggerIndex, 0.05) : {})}>
      <button
        onClick={onToggle}
        type="button"
        aria-expanded={expanded}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md py-3 text-left transition-colors hover:text-accent-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">{header}</div>
        <ChevronDown
          className={cn(
            'size-4 sm:size-5 text-muted-foreground shrink-0 transition-transform duration-200',
            expanded && 'rotate-180',
          )}
        />
      </button>
      {expanded && <div className="space-y-3 pb-4 pt-1">{children}</div>}
    </m.div>
  );
}
