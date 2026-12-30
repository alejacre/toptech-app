'use client';

import { cn } from '@/lib/utils';
import { useFloatingSlot, useOccupiedFloatingSlots } from './floating-slots';

interface StickyBottomBarProps {
  children: React.ReactNode;
  className?: string;
}

/** Mobile-only action bar pinned to the bottom edge; flat, separated by its top border. */
export function StickyBottomBar({ children, className }: StickyBottomBarProps): React.ReactNode {
  useFloatingSlot('bottomBar');
  // Above the signed-in tab bar (56px tabs + 1px border + safe area), which then owns the safe area.
  const { tabBar } = useOccupiedFloatingSlots();
  return (
    <div
      className={cn(
        'fixed left-0 right-0 z-50 md:hidden',
        'bg-background/95 backdrop-blur-sm border-t border-border',
        'pt-3 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]',
        tabBar
          ? 'bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] pb-3'
          : 'bottom-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]',
        className,
      )}
    >
      {children}
    </div>
  );
}
