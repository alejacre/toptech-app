'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, MoreHorizontal, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { TableHead } from '@/components/ui/table';
import type { SortState } from '@/lib/b2b/table-controls';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import type { B2BOperationFeedback } from './use-b2b-operation';

export const B2B_FORM_INPUT_CLASS = 'h-10 px-3 py-2 text-sm';

export function OperationFeedback({ feedback }: { feedback: B2BOperationFeedback }) {
  const isError = feedback.kind === 'error';
  const tone = STATUS_COLORS[isError ? 'danger' : 'success'];

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={cn('rounded-lg border p-3 text-sm', tone.border, tone.bgSubtle, tone.text)}
    >
      {feedback.message}
    </div>
  );
}

/** Warning surface for archived or scope-limited states. */
export function B2BWarningNotice({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      className={cn('rounded-lg border p-4', STATUS_COLORS.warning.border, STATUS_COLORS.warning.bgSubtle, className)}
    />
  );
}

export function B2BField({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  /** Secondary explanation, shown in a tooltip next to the label. */
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={htmlFor} className="text-sm font-normal text-foreground">
          {label}
        </label>
        {hint && <InfoTip text={hint} />}
      </div>
      {children}
    </div>
  );
}

export function B2BTableLoading() {
  const t = useTranslations('b2b.common');

  return (
    <div role="status" aria-label={t('loading')} className="space-y-4 p-4">
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="h-5 animate-pulse rounded-md bg-muted motion-reduce:animate-none"
        />
      ))}
    </div>
  );
}

export function B2BEmptyState({ icon: Icon, message }: { icon: LucideIcon; message: string }) {
  return (
    <div className="px-4 py-10 text-center">
      <Icon className="mx-auto size-6 text-muted-foreground" />
      <p className="mt-2 text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

export type B2BStatusOption = { value: string; label: string };

/**
 * Search + status filter row rendered above a roster table. It only narrows
 * rows already returned by Convex; it never triggers a new read.
 */
export function B2BTableToolbar({
  search,
  onSearchChange,
  status,
  onStatusChange,
  statusOptions,
  resultCount,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  status: string;
  onStatusChange: (value: string) => void;
  statusOptions: B2BStatusOption[];
  resultCount: number;
}) {
  const t = useTranslations('b2b.common');

  return (
    <div className="flex flex-col gap-3 border-b border-border p-3 sm:flex-row">
      <div className="min-w-0 flex-1">
        <Input
          type="search"
          className={B2B_FORM_INPUT_CLASS}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchByEmail')}
          autoComplete="off"
        />
      </div>
      <div className="sm:w-52">
        <NativeSelect
          aria-label={t('filterStatus')}
          className={B2B_FORM_INPUT_CLASS}
          value={status}
          onChange={(event) => onStatusChange(event.target.value)}
        >
          <option value="all">{t('allStatuses')}</option>
          {statusOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      {/* Only announced: the rows below show it. */}
      <p className="sr-only" role="status" aria-live="polite">
        {t('resultCount', { count: resultCount })}
      </p>
    </div>
  );
}

/**
 * Column header with a sort toggle. `aria-sort` lives on the `<th>` so screen
 * readers announce the current order; the sr-only text explains what the
 * button will do or has done.
 */
export function B2BSortableHead<K extends string>({
  label,
  sortKey,
  sort,
  onToggle,
  className,
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onToggle: (key: K) => void;
  className?: string;
}) {
  const t = useTranslations('b2b.common');
  const active = sort.key === sortKey;
  const ascending = active && sort.direction === 'asc';
  const Icon = active ? (ascending ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <TableHead aria-sort={active ? (ascending ? 'ascending' : 'descending') : 'none'} className={className}>
      <button
        type="button"
        onClick={() => onToggle(sortKey)}
        className={cn(
          '-mx-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 font-normal hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active && 'text-foreground',
        )}
      >
        {label}
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="sr-only">
          {active ? t(ascending ? 'sortedAscending' : 'sortedDescending') : t('sortBy', { column: label })}
        </span>
      </button>
    </TableHead>
  );
}

/** Shown when rows exist but the search/status filters hide all of them. */
export function B2BNoMatches({ onClear }: { onClear: () => void }) {
  const t = useTranslations('b2b.common');

  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm text-muted-foreground">{t('noMatches')}</p>
      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onClear}>
        {t('clearFilters')}
      </Button>
    </div>
  );
}

export type B2BAction = {
  id: string;
  label: string;
  destructive?: boolean;
  confirmation?: {
    title: string;
    description: string;
    confirmLabel: string;
    variant?: 'destructive' | 'default';
  };
  onSelect: () => void;
};

export function B2BActionMenu({
  label,
  actions,
  disabled = false,
}: {
  label: string;
  actions: B2BAction[];
  disabled?: boolean;
}) {
  const [pendingAction, setPendingAction] = useState<B2BAction | null>(null);

  function selectAction(action: B2BAction): void {
    if (action.confirmation) {
      setPendingAction(action);
      return;
    }
    action.onSelect();
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={label} title={label}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {actions.map((action) => (
            <DropdownMenuItem
              key={action.id}
              onSelect={() => selectAction(action)}
              className={action.destructive ? 'text-destructive focus:text-destructive' : undefined}
            >
              {action.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={pendingAction?.confirmation?.title ?? ''}
        description={pendingAction?.confirmation?.description ?? ''}
        confirmLabel={pendingAction?.confirmation?.confirmLabel}
        variant={pendingAction?.confirmation?.variant}
        onConfirm={() => pendingAction?.onSelect()}
      />
    </>
  );
}
