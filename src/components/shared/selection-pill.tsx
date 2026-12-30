'use client';

import { m } from 'framer-motion';
import { Pencil } from 'lucide-react';
import { cn } from '@/lib/utils';
import { buttonHover } from '@/lib/constants/animations';

interface SelectionPillProps {
  children: React.ReactNode;
  onClick: () => void;
  className?: string;
}

export function SelectionPill({ children, onClick, className }: SelectionPillProps) {
  return (
    <m.button
      onClick={onClick}
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92 }}
      transition={{ duration: 0.2 }}
      {...buttonHover}
      className={cn(
        'group flex min-w-0 max-w-full items-center gap-2 pl-3 pr-2.5 py-1.5 rounded-lg',
        'border border-foreground/20 transition-all hover:shadow-sm cursor-pointer',
        className,
      )}
    >
      {children}
      <Pencil className="size-3 text-muted-foreground/40 group-hover:text-accent-link transition-colors shrink-0" />
    </m.button>
  );
}
