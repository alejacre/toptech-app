'use client';

import { cn } from '@/lib/utils';

interface ConsentCheckboxProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
  className?: string;
}

/**
 * Reusable consent checkbox for GDPR compliance.
 * Used in forms where personal data is collected.
 */
export function ConsentCheckbox({ id, checked, onChange, children, className }: ConsentCheckboxProps) {
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <div className="relative flex items-center justify-center mt-0.5">
        <input
          type="checkbox"
          id={id}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <label
          htmlFor={id}
          className={cn(
            // The 20px box keeps its look; the ::before extends the hit area to 44px.
            'relative size-5 rounded-md border-2 cursor-pointer transition-all duration-200 before:absolute before:-inset-3',
            'flex items-center justify-center',
            checked ? 'bg-accent border-accent' : 'bg-background border-border hover:border-accent/50',
          )}
        >
          {checked && (
            <svg
              className="size-3 text-accent-foreground"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={3}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          )}
        </label>
      </div>
      <label htmlFor={id} className="text-xs text-muted-foreground leading-relaxed cursor-pointer">
        {children}
      </label>
    </div>
  );
}
