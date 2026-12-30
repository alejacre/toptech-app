import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { StatusColorKey } from '@/lib/constants/design-tokens';

const SIZE_CLASSES = {
  xs: { dot: 'size-1.5', text: 'text-2xs gap-1' },
  sm: { dot: 'size-2', text: 'text-xs gap-1.5' },
} as const;

/** Accent uses the darker link teal so the mark still reads on cream. */
const DOT_CLASSES: Record<Exclude<StatusColorKey, 'neutral'>, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-destructive',
  accent: 'bg-accent-link',
};

interface StatusPillProps {
  /** `neutral` is the ordinary case and gets no mark. */
  tone: StatusColorKey;
  size?: keyof typeof SIZE_CLASSES;
  title?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Status and category label for the admin: plain text, with a small coloured
 * mark only on the statuses an admin must notice, so a column stays calm.
 */
export function StatusPill({ tone, size = 'sm', title, className, children }: StatusPillProps): React.ReactNode {
  const sizes = SIZE_CLASSES[size];
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center font-normal whitespace-nowrap',
        sizes.text,
        tone === 'neutral' ? 'text-muted-foreground' : 'text-foreground',
        className,
      )}
    >
      {tone !== 'neutral' && (
        <span
          aria-hidden="true"
          data-tone={tone}
          className={cn('inline-block shrink-0', DOT_CLASSES[tone], sizes.dot)}
        />
      )}
      {children}
    </span>
  );
}

type StatusSelectProps = Omit<React.ComponentProps<'select'>, 'className'>;

/** Text of the `<option>` whose value matches, so the pill can size itself to it. */
function selectedOptionLabel(children: React.ReactNode, value: unknown): React.ReactNode {
  const options = React.Children.toArray(children).filter(React.isValidElement) as React.ReactElement<{
    value?: unknown;
    children?: React.ReactNode;
  }>[];
  const match = options.find((option) => String(option.props.value) === String(value)) ?? options[0];
  return match?.props.children ?? null;
}

/**
 * Editable status: a neutral pill with the label and a chevron. A native select is as wide as its
 * longest option, which left the chevron far from short labels, so the pill
 * shows the selected label and chevron itself and an invisible native select
 * covers it: keyboard, screen readers and the OS picker still work. Below `md`
 * it grows to a 44px touch target; the invisible select keeps 16px text so iOS
 * Safari does not zoom, while the visible label stays list-sized.
 */
export function StatusSelect({ children, ...props }: StatusSelectProps): React.ReactNode {
  return (
    <span
      className={cn(
        'relative inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-background py-0.5 pl-2 pr-1.5 text-xs leading-4 font-normal whitespace-nowrap text-foreground transition-colors hover:bg-muted',
        'max-md:min-h-11 max-md:pl-2.5 max-md:pr-2 max-md:text-sm',
        'focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1',
      )}
    >
      <span aria-hidden="true">{selectedOptionLabel(children, props.value ?? props.defaultValue)}</span>
      <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-muted-foreground max-md:size-4" />
      <select
        {...props}
        className="absolute inset-0 size-full cursor-pointer appearance-none rounded-full opacity-0 max-md:text-base"
      >
        {children}
      </select>
    </span>
  );
}
