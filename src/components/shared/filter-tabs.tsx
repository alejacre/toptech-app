'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

export interface FilterTabItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  /** Results behind the option; only the phone sheet's "Ver N resultados" button shows it. */
  count?: number;
}

interface FilterTabsProps {
  items: FilterTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  /** A tool's tabs also tint the hover border (every tool shares the accent). */
  featureKey?: FeatureKey;
  size?: 'sm' | 'default';
  scrollable?: boolean;
  className?: string;
}

export function FilterTabs({
  items,
  activeId,
  onChange,
  featureKey,
  size = 'default',
  scrollable = false,
  className,
}: FilterTabsProps) {
  const tAria = useTranslations('common.aria');

  return (
    <div
      role="tablist"
      aria-label={tAria('filterOptions')}
      className={cn(scrollable && 'overflow-x-auto scrollbar-hide snap-x snap-mandatory', className)}
    >
      <div className={cn('flex gap-2', scrollable ? 'min-w-max' : 'flex-wrap')}>
        {items.map((item) => {
          const isActive = item.id === activeId;

          return (
            <Button
              key={item.id}
              role="tab"
              aria-selected={isActive}
              variant="ghost"
              size={size}
              onClick={() => onChange(item.id)}
              className={cn(
                'flex-shrink-0',
                scrollable && 'snap-start',
                isActive
                  ? 'bg-accent text-accent-foreground hover:bg-accent/90 hover:text-accent-foreground'
                  : cn(
                      'bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground',
                      featureKey && 'hover:border-accent/50',
                    ),
              )}
            >
              {item.icon && <span className="flex-shrink-0">{item.icon}</span>}
              <span>{item.label}</span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
