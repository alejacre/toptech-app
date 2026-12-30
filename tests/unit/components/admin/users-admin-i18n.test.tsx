import type React from 'react';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { BulkActionsToolbar } from '@/components/admin/details/users/users-toolbar';
import { UsersTable } from '@/components/admin/details/users/users-table';
import { PlanBadge } from '@/components/admin/details/users/badges';

type MotionProps = React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
const MOTION_ONLY = ['initial', 'animate', 'exit', 'transition', 'variants', 'layout'];

function stripMotion(props: MotionProps) {
  return Object.fromEntries(Object.entries(props).filter(([k]) => !MOTION_ONLY.includes(k)));
}

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: MotionProps) => <div {...stripMotion(props)}>{children}</div>,
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

const noop = () => {};

function renderToolbar(overrides: Partial<React.ComponentProps<typeof BulkActionsToolbar>> = {}) {
  return render(
    <BulkActionsToolbar
      selectedCount={3}
      isProcessing={false}
      onSubscribe={noop}
      onUnsubscribe={noop}
      onExportProgress={noop}
      isExportingProgress={false}
      progressExportError={null}
      onCancel={noop}
      {...overrides}
    />,
  );
}

function renderTable(overrides: Partial<React.ComponentProps<typeof UsersTable>> = {}) {
  return render(
    <UsersTable
      paginatedUsers={[]}
      allSelected={false}
      selectedIds={new Set()}
      onSelect={noop}
      onSelectAll={noop}
      onOpenDetail={noop}
      emptyState={{ kind: 'none' }}
      hasActiveFilters={false}
      clearFilters={noop}
      currentPage={1}
      totalPages={1}
      onPageChange={noop}
      sortOption="newest"
      onSortChange={noop}
      {...overrides}
    />,
  );
}

describe('BulkActionsToolbar', () => {
  // The hook emits a machine-readable code so the copy lives in the catalog, not in the hook.
  it('renders the export error code through its i18n key', () => {
    renderToolbar({ progressExportError: 'selectionRange' });
    expect(screen.getByRole('alert')).toHaveTextContent('exportError.selectionRange');
  });

  it('disables the export and explains the 25-user cap when the selection is too large', () => {
    renderToolbar({ selectedCount: 26 });
    expect(screen.getByRole('button', { name: 'exportProgress' })).toBeDisabled();
    expect(screen.getByText('exportLimitHint')).toBeInTheDocument();
  });

  it('does not show the cap hint for a valid selection', () => {
    renderToolbar({ selectedCount: 25 });
    expect(screen.getByRole('button', { name: 'exportProgress' })).toBeEnabled();
    expect(screen.queryByText('exportLimitHint')).not.toBeInTheDocument();
  });
});

describe('UsersTable empty state', () => {
  it('picks the per-filter empty message so each locale can phrase it correctly', () => {
    renderTable({ emptyState: { kind: 'filter', filter: 'blocked' }, hasActiveFilters: true });
    expect(screen.getByText('empty.byFilter.blocked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'filters.clear' })).toBeInTheDocument();
  });

  it('uses the search message when a query produced no rows', () => {
    renderTable({ emptyState: { kind: 'search', query: 'nobody' }, hasActiveFilters: true });
    expect(screen.getByText('empty.search')).toBeInTheDocument();
  });

  it('offers no clear-filters action when nothing is filtered', () => {
    renderTable();
    expect(screen.getByText('empty.noResults')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'filters.clear' })).not.toBeInTheDocument();
  });
});

describe('PlanBadge', () => {
  it('maps legacy plan codes onto the display tier key', () => {
    render(<PlanBadge planCode="basic_monthly_19" />);
    expect(screen.getByText('plan.followup')).toBeInTheDocument();
  });

  it('falls back to the free tier for unknown or missing codes', () => {
    render(<PlanBadge planCode="mystery_plan" />);
    expect(screen.getByText('plan.free')).toBeInTheDocument();
  });
});
