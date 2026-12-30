'use client';

import { useId } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { SelectionPill } from '@/components/shared/selection-pill';
import { cn } from '@/lib/utils';

// Building blocks shared by the tool wizards (CV Roast, Brand Boost, Salary
// Radar, Cover Letter, Mock Interview): one selection state, one pill, one
// panel, one submit button.

type ButtonProps = React.ComponentProps<typeof Button>;

interface OptionButtonProps extends Omit<ButtonProps, 'variant'> {
  selected: boolean;
}

/** Single-choice option in a wizard grid: solid accent when selected. */
export function OptionButton({ selected, className, children, ...props }: OptionButtonProps): React.ReactNode {
  return (
    <Button
      type="button"
      variant="outline"
      aria-pressed={selected}
      className={cn(
        'h-auto min-h-11 whitespace-normal',
        selected
          ? 'bg-accent text-accent-foreground border-accent hover:bg-accent/90 hover:text-accent-foreground focus-visible:bg-accent'
          : 'bg-secondary border-border hover:border-accent/50 focus-visible:bg-secondary',
        className,
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

interface WizardPillProps {
  onClick: () => void;
  icon?: LucideIcon;
  children: React.ReactNode;
}

/** Summary of a completed wizard step; clicking it reopens the step. */
export function WizardPill({ onClick, icon: Icon, children }: WizardPillProps): React.ReactNode {
  return (
    <SelectionPill onClick={onClick} className="bg-accent/10 border-accent/30">
      {Icon && <Icon className="size-4 text-accent-link shrink-0" />}
      <span className="min-w-0 truncate text-sm font-bold text-foreground">{children}</span>
    </SelectionPill>
  );
}

/** Surface that groups the fields of one wizard step. */
export function WizardPanel({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('bg-secondary border border-border rounded-lg p-4 sm:p-5', className)}>{children}</div>;
}

/** What keeps a tool from starting: its required fields first, then the privacy consent. */
export type SubmitBlocker = 'form' | 'consent';

export function getSubmitBlocker({
  isFormValid,
  privacyConsent,
}: {
  isFormValid: boolean;
  privacyConsent: boolean;
}): SubmitBlocker | null {
  if (!isFormValid) return 'form';
  if (!privacyConsent) return 'consent';
  return null;
}

interface ToolSubmitButtonProps extends Omit<ButtonProps, 'variant' | 'size'> {
  /** Why the button is disabled; shown under it so a greyed-out start is never a dead end. */
  blockedBy?: SubmitBlocker | null;
  /** Layout of the whole block, hint included (e.g. `hidden sm:flex`); `className` styles the button. */
  wrapperClassName?: string;
}

const ACTIVATION_KEYS = new Set(['Enter', ' ']);

/**
 * Final call to action of a tool wizard (inline on desktop, sticky on mobile).
 * Blocked by something the user can fix, it stays focusable (`aria-disabled`)
 * so keyboard and screen-reader users reach it and hear the reason; activation
 * is swallowed. A busy (loading) button is a plain disabled one.
 */
export function ToolSubmitButton({
  blockedBy,
  wrapperClassName,
  className,
  children,
  disabled,
  onClick,
  onKeyDown,
  ...props
}: ToolSubmitButtonProps) {
  const t = useTranslations('tools.common');
  const hintId = useId();
  const blocked = Boolean(disabled && blockedBy);
  const hint = blocked && blockedBy ? t(`submitHint.${blockedBy}`) : null;
  return (
    <div className={cn('flex w-full flex-col gap-2', wrapperClassName)}>
      <Button
        size="lg"
        className={cn('w-full gap-2', blocked && 'cursor-not-allowed opacity-50', className)}
        {...props}
        disabled={disabled && !blocked}
        aria-disabled={blocked || undefined}
        aria-describedby={hint ? hintId : props['aria-describedby']}
        onClick={(event) => {
          if (blocked) {
            event.preventDefault();
            return;
          }
          onClick?.(event);
        }}
        onKeyDown={(event) => {
          if (blocked && ACTIVATION_KEYS.has(event.key)) event.preventDefault();
          onKeyDown?.(event);
        }}
      >
        {children}
      </Button>
      {hint && (
        <p id={hintId} className="text-center text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
