'use client';

import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface RowOverflowAction {
  label: string;
  onSelect: () => void;
  /** Deleting or irreversible: shown in the destructive tone. */
  destructive?: boolean;
}

interface RowOverflowMenuProps {
  /** Accessible name of the trigger, e.g. "More actions for Ana". */
  label: string;
  actions: RowOverflowAction[];
  disabled?: boolean;
}

/** The "…" menu of an admin row: rare actions (cancel, delete) that should not sit next to the main one. */
export function RowOverflowMenu({ label, actions, disabled }: RowOverflowMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={label}
          className="text-muted-foreground hover:text-foreground"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.label}
            onSelect={action.onSelect}
            className={cn(action.destructive && 'text-destructive focus:bg-destructive/10 focus:text-destructive')}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
