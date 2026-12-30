import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Segmented progress bar plus "Pregunta X de N"; `current` is zero-based. */
export function DiagnosticProgress({ total, current, label }: { total: number; current: number; label: string }) {
  return (
    <>
      <div className="flex gap-1.5" aria-hidden="true">
        {Array.from({ length: total }, (_, index) => (
          <span key={index} className={cn('h-1.5 flex-1 rounded-full', index <= current ? 'bg-accent' : 'bg-muted')} />
        ))}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{label}</p>
    </>
  );
}

interface DiagnosticOptionProps {
  selected: boolean;
  disabled?: boolean;
  /** Multi-select: a checkbox square says several answers fit; `space` keeps the exclusive option aligned without one. */
  multi?: boolean | 'space';
  onClick: () => void;
  children: ReactNode;
}

/** One big tappable answer card. */
export function DiagnosticOption({ selected, disabled, multi, onClick, children }: DiagnosticOptionProps) {
  return (
    <Button
      variant="outline"
      size="xl"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-auto min-h-12 justify-start whitespace-normal text-left aria-pressed:border-accent aria-pressed:bg-accent/10',
        multi && 'gap-3 aria-pressed:ring-1 aria-pressed:ring-accent',
      )}
    >
      {multi === 'space' && <span aria-hidden="true" className="size-5 shrink-0" />}
      {multi === true && (
        <span
          aria-hidden="true"
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded-md border-2',
            selected ? 'border-accent-link bg-accent-link text-background' : 'border-muted-foreground/50',
          )}
        >
          {selected && <Check className="size-4" />}
        </span>
      )}
      {children}
    </Button>
  );
}
