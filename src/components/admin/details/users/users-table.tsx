'use client';

import { memo, useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PlanBadge, RoleBadge, TesterBadge } from './badges';
import { FEATURE_KEYS, type SortOption, type UserWithCredits, type UsersEmptyState } from './types';

/** Every tool run of the user, one number; the per-tool split lives in the user detail. */
function totalUses(credits: UserWithCredits['credits']): number {
  return FEATURE_KEYS.reduce((sum, key) => sum + credits[key].used, 0);
}

const UserRow = memo(function UserRow({
  user,
  selected,
  onSelect,
  onOpenDetail,
}: {
  user: UserWithCredits;
  selected: boolean;
  onSelect: (userId: string) => void;
  onOpenDetail: (user: UserWithCredits) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('admin.users');
  const emailId = useId();
  const intlLocale = getIntlLocale(locale);
  const createdLabel = new Intl.DateTimeFormat(intlLocale, { day: 'numeric', month: 'short' }).format(
    new Date(user.createdAt),
  );
  const uses = totalUses(user.credits);

  return (
    // The whole row opens the user; the email is the keyboard way in. A block shows as its badge, not a row tint.
    <TableRow onOpen={() => onOpenDetail(user)}>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={selected} onCheckedChange={() => onSelect(user.id)} aria-labelledby={emailId} />
      </TableCell>

      <TableCell>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              id={emailId}
              onClick={() => onOpenDetail(user)}
              aria-haspopup="dialog"
              className="block max-w-36 truncate rounded-sm text-left text-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-[360px]"
            >
              {user.email}
            </button>
            {/* From md the plan has its own column; on a phone only a paid one is worth the space. */}
            {user.planCode && user.planCode !== 'free' && (
              <span className="md:hidden">
                <PlanBadge planCode={user.planCode} />
              </span>
            )}
          </div>
          {(user.isBlocked || user.isWhitelisted || user.isAdmin || user.isTester) && (
            <div className="flex flex-wrap items-center gap-x-3 mt-0.5">
              {user.isBlocked && <RoleBadge type="blocked" />}
              {user.isWhitelisted && <RoleBadge type="vip" />}
              {user.isAdmin && <RoleBadge type="admin" />}
              {user.isTester && <TesterBadge activatedAt={user.testerActivatedAt} />}
            </div>
          )}
        </div>
      </TableCell>

      <TableCell className="hidden md:table-cell">
        <PlanBadge planCode={user.planCode} />
      </TableCell>

      <TableCell
        className={cn(
          'hidden text-right text-sm tabular-nums md:table-cell',
          uses === 0 ? 'text-muted-foreground' : 'text-foreground',
        )}
      >
        {user.mockInterviewUsedIsLowerBound
          ? t('table.usesAtLeast', { count: new Intl.NumberFormat(intlLocale).format(uses) })
          : new Intl.NumberFormat(intlLocale).format(uses)}
      </TableCell>

      <TableCell className="text-right text-xs tabular-nums text-muted-foreground whitespace-nowrap">
        {createdLabel}
      </TableCell>
    </TableRow>
  );
});

type SortColumn = 'user' | 'date';

/** First click on a column picks its natural order; the next one flips it. */
const COLUMN_SORTS: Record<SortColumn, [SortOption, SortOption]> = {
  user: ['email-asc', 'email-desc'],
  date: ['newest', 'oldest'],
};

function SortableHead({
  column,
  sortOption,
  onSortChange,
  className,
  children,
}: {
  column: SortColumn;
  sortOption: SortOption;
  onSortChange: (option: SortOption) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const [first, second] = COLUMN_SORTS[column];
  const active = sortOption === first || sortOption === second;
  // Ascending for A-Z and oldest-first; descending for Z-A and newest-first.
  const ascending = sortOption === 'email-asc' || sortOption === 'oldest';
  const Arrow = ascending ? ArrowUp : ArrowDown;
  return (
    <TableHead aria-sort={active ? (ascending ? 'ascending' : 'descending') : 'none'} className={className}>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => onSortChange(sortOption === first ? second : first)}
        className={cn('-mx-2 gap-1', active ? 'text-foreground' : 'text-muted-foreground')}
      >
        {children}
        {active && <Arrow className="size-3" aria-hidden />}
      </Button>
    </TableHead>
  );
}

export function UsersTable({
  paginatedUsers,
  allSelected,
  selectedIds,
  onSelect,
  onSelectAll,
  onOpenDetail,
  emptyState,
  hasActiveFilters,
  clearFilters,
  currentPage,
  totalPages,
  onPageChange,
  sortOption,
  onSortChange,
}: {
  paginatedUsers: UserWithCredits[];
  allSelected: boolean;
  selectedIds: Set<string>;
  onSelect: (userId: string) => void;
  onSelectAll: () => void;
  onOpenDetail: (user: UserWithCredits) => void;
  emptyState: UsersEmptyState;
  hasActiveFilters: boolean;
  clearFilters: () => void;
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  sortOption: SortOption;
  onSortChange: (option: SortOption) => void;
}) {
  const t = useTranslations('admin.users');

  const emptyStateMessage =
    emptyState.kind === 'search'
      ? t('empty.search', { query: emptyState.query })
      : emptyState.kind === 'filter'
        ? t(`empty.byFilter.${emptyState.filter}`)
        : t('empty.noResults');

  return (
    <>
      <div className="rounded-lg border border-border bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox checked={allSelected} onCheckedChange={onSelectAll} aria-label={t('table.selectAll')} />
              </TableHead>
              <SortableHead column="user" sortOption={sortOption} onSortChange={onSortChange}>
                {t('table.user')}
              </SortableHead>
              <TableHead className="hidden md:table-cell">{t('table.plan')}</TableHead>
              <TableHead className="hidden text-right md:table-cell">{t('table.uses')}</TableHead>
              <SortableHead column="date" sortOption={sortOption} onSortChange={onSortChange} className="text-right">
                {t('table.date')}
              </SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginatedUsers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8">
                  <div className="flex flex-col items-center justify-center text-center">
                    <p className="text-sm text-muted-foreground">{emptyStateMessage}</p>
                    {hasActiveFilters && (
                      <Button
                        variant="link"
                        size="sm"
                        onClick={clearFilters}
                        className="mt-2 text-accent-link hover:text-accent-link/80 transition-colors"
                      >
                        {t('filters.clear')}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              paginatedUsers.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  selected={selectedIds.has(user.id)}
                  onSelect={onSelect}
                  onOpenDetail={onOpenDetail}
                />
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 mt-4">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage === 1}
            aria-label={t('pagination.previous')}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="text-sm text-muted-foreground min-w-[60px] text-center">
            {t('pagination.page', { current: currentPage, total: totalPages })}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage === totalPages}
            aria-label={t('pagination.next')}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
    </>
  );
}
