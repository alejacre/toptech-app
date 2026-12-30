'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { Check } from 'lucide-react';

interface CheckboxProps {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  id?: string;
  className?: string;
  disabled?: boolean;
  /** Accessible name for a checkbox with no visible label. */
  'aria-label'?: string;
  /** Id of the element that names the checkbox, when that text is on screen. */
  'aria-labelledby'?: string;
  ref?: React.Ref<HTMLButtonElement>;
}

function Checkbox({
  checked = false,
  onCheckedChange,
  id,
  className,
  disabled,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ref,
}: CheckboxProps) {
  return (
    <button
      ref={ref}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      id={id}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!checked)}
      className={cn(
        'peer size-5 shrink-0 rounded-md border border-muted-foreground ring-offset-background',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        'disabled:cursor-not-allowed disabled:opacity-50',
        checked && 'bg-accent border-accent text-accent-foreground',
        className,
      )}
    >
      {checked && <Check className="size-3.5 mx-auto" />}
    </button>
  );
}

export { Checkbox };
