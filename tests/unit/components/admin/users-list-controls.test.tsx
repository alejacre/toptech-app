import type React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockUseMutation } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { UsersFilterBar } from '@/components/admin/details/users/users-toolbar';
import { UsersTable } from '@/components/admin/details/users/users-table';
import { VipQuickAdd } from '@/components/admin/vip-quick-add';
import type { UserWithCredits } from '@/components/admin/details/users/types';

const noop = () => {};

const credit = { used: 0, limit: 1 };
const USER = {
  id: 'user_1',
  email: 'ana@example.com',
  createdAt: Date.UTC(2026, 9, 2),
  newsletterStatus: null,
  isBlocked: false,
  isWhitelisted: true,
  credits: {
    cvRoast: credit,
    salary: credit,
    linkedin: credit,
    mockInterview: credit,
    coverLetter: credit,
    resumeBuilder: credit,
  },
} as unknown as UserWithCredits;

function renderTable(overrides: Partial<React.ComponentProps<typeof UsersTable>> = {}) {
  return render(
    <UsersTable
      paginatedUsers={[USER]}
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

describe('UsersTable', () => {
  it('fills the wide table with the plan and one total of uses; the per-tool split stays in the detail', () => {
    renderTable({
      paginatedUsers: [
        {
          ...USER,
          planCode: 'pro_3m_150',
          credits: { ...USER.credits, cvRoast: { used: 3, limit: 5 }, salary: { used: 2, limit: null } },
        },
      ],
    });
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['', 'table.user', 'table.plan', 'table.uses', 'table.date']);

    const [, , planCell, usesCell] = screen.getAllByRole('cell');
    expect(planCell).toHaveTextContent('plan.pro');
    // 3 + 2 + four tools at 0: one number, no per-tool breakdown in the list.
    expect(usesCell).toHaveTextContent(/^5$/);
    expect(screen.queryByText('features.cvRoast.short')).not.toBeInTheDocument();
    expect(screen.getByText('role.vip')).toBeInTheDocument();
  });

  it('opens a user from anywhere on the row, and from the keyboard through the email', async () => {
    const user = userEvent.setup();
    const onOpenDetail = vi.fn();
    const onSelect = vi.fn();
    renderTable({ onOpenDetail, onSelect });

    await user.click(screen.getByText('role.vip'));
    expect(onOpenDetail).toHaveBeenCalledTimes(1);

    screen.getByRole('button', { name: 'ana@example.com' }).focus();
    await user.keyboard('{Enter}');
    expect(onOpenDetail).toHaveBeenCalledTimes(2);

    // Ticking the checkbox selects the row without opening it.
    await user.click(screen.getByRole('checkbox', { name: 'ana@example.com' }));
    expect(onSelect).toHaveBeenCalledWith('user_1');
    expect(onOpenDetail).toHaveBeenCalledTimes(2);
  });

  it('sorts from the column headers instead of a sort menu', async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();
    const { rerender } = renderTable({ onSortChange });

    expect(screen.getByRole('columnheader', { name: 'table.date' })).toHaveAttribute('aria-sort', 'descending');
    await user.click(screen.getByRole('button', { name: 'table.date' }));
    expect(onSortChange).toHaveBeenLastCalledWith('oldest');

    await user.click(screen.getByRole('button', { name: 'table.user' }));
    expect(onSortChange).toHaveBeenLastCalledWith('email-asc');

    rerender(
      <UsersTable
        paginatedUsers={[USER]}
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
        sortOption="email-asc"
        onSortChange={onSortChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'table.user' })).toHaveAttribute('aria-sort', 'ascending');
    await user.click(screen.getByRole('button', { name: 'table.user' }));
    expect(onSortChange).toHaveBeenLastCalledWith('email-desc');
  });
});

describe('UsersFilterBar', () => {
  it('filters with one click on a chip, with no dropdowns', async () => {
    const user = userEvent.setup();
    const onStatusFilterChange = vi.fn();
    render(
      <UsersFilterBar
        searchQuery=""
        onSearchChange={noop}
        statusFilter="all"
        onStatusFilterChange={onStatusFilterChange}
        filteredCount={10}
        loadedCount={10}
        allUsersLoaded
      />,
    );

    // The same chips as every other admin list filter.
    const [wide] = screen.getAllByRole('radiogroup', { name: 'filters.sheetTitle' }).slice(-1);
    await user.click(within(wide).getByRole('radio', { name: /filters\.vip/ }));
    expect(onStatusFilterChange).toHaveBeenCalledWith('vip');
    expect(screen.queryByRole('button', { name: /sort\./ })).not.toBeInTheDocument();
  });
});

describe('VipQuickAdd', () => {
  it('adds a VIP from a sheet opened by one toolbar button', async () => {
    const user = userEvent.setup();
    const addEmail = vi.fn().mockResolvedValue({ alreadyExisted: false });
    mockUseMutation.mockReturnValue(addEmail);
    render(<VipQuickAdd />);

    expect(screen.queryByLabelText('emailLabel')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'open' }));
    await user.type(screen.getByLabelText('emailLabel'), 'vip@example.com');
    await user.type(screen.getByLabelText('noteLabel'), 'Partner');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => expect(addEmail).toHaveBeenCalledWith({ email: 'vip@example.com', note: 'Partner' }));
    expect(await screen.findByRole('status')).toHaveTextContent('feedback.added');
  });
});
