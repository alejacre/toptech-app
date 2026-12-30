'use client';

import { useState, useMemo, useDeferredValue, useCallback } from 'react';
import { useConvex, useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { api } from '../../../../../convex/_generated/api';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { downloadStudentProgressCsv } from '@/lib/admin/student-progress-csv';
import { FEATURE_LIMIT_FIELDS } from '@/lib/constants/plan-limits';
import {
  USERS_PER_PAGE,
  USERS_LOAD_BATCH,
  STATUS_FILTER_OPTIONS,
  MAX_PROGRESS_EXPORT_USERS,
  matchesStatusFilter,
  compareUsers,
  getSelectedUsers,
  type NewsletterStatus,
  type StatusFilter,
  type SortOption,
  type UserWithCredits,
  type EditableFeature,
  type LimitValues,
  type UsersEmptyState,
  type ProgressExportError,
  type UsersActionError,
} from './types';

function matchesFilters(searchQuery: string, statusFilter: StatusFilter) {
  const q = searchQuery.trim().toLowerCase();
  const matchesStatus = matchesStatusFilter(statusFilter);
  return (user: UserWithCredits): boolean => user.email.toLowerCase().includes(q) && matchesStatus(user);
}

const isStatusFilter = oneOf(STATUS_FILTER_OPTIONS);
const isSort = oneOf<SortOption>(['newest', 'oldest', 'email-asc', 'email-desc']);

/** Typing pause before a search goes to the server. */
export const USER_SEARCH_DEBOUNCE_MS = 250;

/**
 * All state, mutations, and derived data for the admin users view. Users load
 * from the server in batches (newest first). A search also asks the server for
 * every user whose email starts with it, so it reaches accounts not loaded
 * yet; the chips and the list without a search cover the users
 * loaded so far, and the view says so until every batch is in.
 */
export function useUsersAdmin() {
  const convex = useConvex();
  const {
    results,
    status: loadStatus,
    loadMore,
  } = usePaginatedQuery(api.admin.getUsersWithCredits, {}, { initialNumItems: USERS_LOAD_BATCH });
  const users = loadStatus === 'LoadingFirstPage' ? undefined : results;
  const canLoadMore = loadStatus === 'CanLoadMore';
  const isLoadingMore = loadStatus === 'LoadingMore';
  const allUsersLoaded = loadStatus === 'Exhausted';
  const handleLoadMore = useCallback(() => loadMore(USERS_LOAD_BATCH), [loadMore]);
  const subscribe = useMutation(api.newsletter.subscribe);
  const unsubscribe = useMutation(api.newsletter.unsubscribe);
  const bulkAction = useMutation(api.newsletter.bulkSubscribe);
  const setUserBlocked = useMutation(api.admin.setUserBlocked);
  const updateUserLimits = useMutation(api.admin.updateUserLimits);
  const setAdmin = useMutation(api.users.setAdmin);
  const setTester = useMutation(api.users.setTester);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [detailUser, setDetailUser] = useState<UserWithCredits | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [blockingId, setBlockingId] = useState<string | null>(null);
  const [adminToggleId, setAdminToggleId] = useState<string | null>(null);
  const [testerToggleId, setTesterToggleId] = useState<string | null>(null);
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [isExportingProgress, setIsExportingProgress] = useState(false);
  const [progressExportError, setProgressExportError] = useState<ProgressExportError | null>(null);
  const [isSavingLimits, setIsSavingLimits] = useState(false);
  // Last failed toggle, limits save or bulk action, shown until the next attempt.
  const [actionError, setActionError] = useState<UsersActionError | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useQueryParam<StatusFilter>('status', 'all', isStatusFilter);
  const [sortOption, setSortOption] = useQueryParam<SortOption>('sort', 'newest', isSort);
  const [currentPage, setCurrentPage] = useState(1);

  const handleToggleNewsletter = async (email: string, currentStatus: NewsletterStatus) => {
    setProcessingId(email);
    setActionError(null);
    try {
      if (currentStatus === 'active') {
        await unsubscribe({ email });
      } else {
        await subscribe({ email });
      }
    } catch {
      setActionError('toggle');
    } finally {
      setProcessingId(null);
    }
  };

  const handleToggleBlock = async (user: UserWithCredits) => {
    setBlockingId(user.id);
    setActionError(null);
    try {
      await setUserBlocked({ userId: user.id, isBlocked: !user.isBlocked });
    } catch {
      setActionError('toggle');
    } finally {
      setBlockingId(null);
    }
  };

  const handleToggleAdmin = async (user: UserWithCredits) => {
    setAdminToggleId(user.id);
    setActionError(null);
    try {
      await setAdmin({ email: user.email, isAdmin: !user.isAdmin });
    } catch {
      setActionError('toggle');
    } finally {
      setAdminToggleId(null);
    }
  };

  const handleToggleTester = async (user: UserWithCredits) => {
    setTesterToggleId(user.id);
    setActionError(null);
    try {
      await setTester({ email: user.email, isTester: !user.isTester });
    } catch {
      setActionError('toggle');
    } finally {
      setTesterToggleId(null);
    }
  };

  /** True once saved; on failure the error shows in the modal and the edits stay. */
  const handleSaveLimits = async (limits: LimitValues): Promise<boolean> => {
    if (!detailUser) {
      setActionError('limits');
      return false;
    }
    setIsSavingLimits(true);
    setActionError(null);
    try {
      await updateUserLimits({
        userId: detailUser.id,
        ...Object.fromEntries(
          Object.entries(limits).map(([feature, limit]) => [FEATURE_LIMIT_FIELDS[feature as EditableFeature], limit]),
        ),
      });
      return true;
    } catch {
      setActionError('limits');
      return false;
    } finally {
      setIsSavingLimits(false);
    }
  };

  const handleSelect = useCallback((userId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }, []);

  // A new detail starts without the previous user's error.
  const handleOpenDetail = useCallback((u: UserWithCredits) => {
    setActionError(null);
    setDetailUser(u);
  }, []);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  // The server search runs once typing pauses. Until its answer for the current
  // text lands, the previous answer stays (the email test below drops its rows
  // that no longer match), so the list does not flicker while typing.
  const debouncedSearch = useDebouncedValue(searchQuery.trim(), USER_SEARCH_DEBOUNCE_MS);
  const serverSearch = useQuery(
    api.admin.searchUsersWithCredits,
    debouncedSearch ? { search: debouncedSearch } : 'skip',
  );
  const [lastServerSearch, setLastServerSearch] = useState(serverSearch);
  useAdjustOnChange(() => {
    if (serverSearch !== undefined) setLastServerSearch(serverSearch);
  }, [serverSearch]);
  const isSearching = searchQuery.trim() !== '';
  const shownServerSearch = isSearching ? (serverSearch ?? lastServerSearch) : undefined;
  const searchPending = isSearching && (debouncedSearch !== searchQuery.trim() || serverSearch === undefined);
  // More users start with the search than the server returned (its cap).
  const searchHasMore = isSearching && !searchPending && (serverSearch?.hasMore ?? false);

  // The loaded users plus, while searching, the server's matches not loaded yet.
  const candidateUsers = useMemo(() => {
    if (!deferredSearchQuery.trim() || !shownServerSearch) return users;
    const byId = new Map((users ?? []).map((u) => [u.id as string, u]));
    for (const u of shownServerSearch.users) if (!byId.has(u.id)) byId.set(u.id, u);
    return [...byId.values()];
  }, [users, shownServerSearch, deferredSearchQuery]);

  // Every candidate that matches; paginatedUsers is the visible slice. A server
  // match from a shorter, older search is dropped here by the same email test.
  const filteredUsers = useMemo(
    () =>
      (candidateUsers ?? []).filter(matchesFilters(deferredSearchQuery, statusFilter)).sort(compareUsers(sortOption)),
    [candidateUsers, deferredSearchQuery, statusFilter, sortOption],
  );

  // A new search or filter clears the selection, so a hidden tick never comes
  // back when the list widens. Keyed on the deferred query so a select-all
  // clicked over the stale, broader list is cleared once the narrow one lands.
  useAdjustOnChange(() => setSelectedIds(new Set()), [deferredSearchQuery, statusFilter]);

  // The one selection the count, header checkbox, export cap and bulk payloads
  // read, in list order.
  const selectedUsers = useMemo(() => getSelectedUsers(filteredUsers, selectedIds), [filteredUsers, selectedIds]);
  const selectedCount = selectedUsers.length;
  const allSelected = filteredUsers.length > 0 && selectedCount === filteredUsers.length;

  const handleBulkSubscribe = async () => {
    const emails = selectedUsers.map((user) => user.email);
    setIsBulkProcessing(true);
    setActionError(null);
    try {
      await bulkAction({ emails, action: 'subscribe' });
      setSelectedIds(new Set());
    } catch {
      setActionError('bulk');
    } finally {
      setIsBulkProcessing(false);
    }
  };

  const handleBulkUnsubscribe = async () => {
    const emails = selectedUsers.map((user) => user.email);
    setIsBulkProcessing(true);
    setActionError(null);
    try {
      await bulkAction({ emails, action: 'unsubscribe' });
      setSelectedIds(new Set());
    } catch {
      setActionError('bulk');
    } finally {
      setIsBulkProcessing(false);
    }
  };

  const handleExportProgress = async () => {
    if (selectedCount === 0 || selectedCount > MAX_PROGRESS_EXPORT_USERS) {
      setProgressExportError('selectionRange');
      return;
    }

    setIsExportingProgress(true);
    setProgressExportError(null);
    try {
      const report = await convex.action(api.admin.getStudentProgressReport, {
        userIds: selectedUsers.map((user) => user.id),
      });
      downloadStudentProgressCsv(report.rows);
    } catch {
      setProgressExportError('failed');
    } finally {
      setIsExportingProgress(false);
    }
  };

  // Any filter change starts over on the first page.
  useAdjustOnChange(() => setCurrentPage(1), [searchQuery, statusFilter, sortOption]);

  // Selects every matching loaded user on every page, or clears once all are selected.
  const handleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(filteredUsers.map((u) => u.id)));
  };

  const totalPages = Math.ceil(filteredUsers.length / USERS_PER_PAGE);
  // A live update can shrink the list under the open page (e.g. the last user on it is deleted);
  // show the last page that still exists instead of an empty one.
  const page = Math.min(currentPage, Math.max(totalPages, 1));

  const paginatedUsers = useMemo(
    () => filteredUsers.slice((page - 1) * USERS_PER_PAGE, page * USERS_PER_PAGE),
    [filteredUsers, page],
  );

  // Keep detail modal in sync with live data
  // The open detail follows live data while its user is listed, and keeps the
  // row it was opened with otherwise (a server match the search no longer shows).
  const liveDetailUser = detailUser && (candidateUsers?.find((u) => u.id === detailUser.id) ?? detailUser);

  const hasActiveFilters = statusFilter !== 'all' || searchQuery !== '';

  function clearFilters(): void {
    setSearchQuery('');
    setStatusFilter('all');
    setSortOption('newest');
  }

  function getEmptyState(): UsersEmptyState {
    if (searchQuery) return { kind: 'search', query: searchQuery };
    if (statusFilter !== 'all') return { kind: 'filter', filter: statusFilter };
    return { kind: 'none' };
  }

  return {
    users,
    canLoadMore,
    isLoadingMore,
    allUsersLoaded,
    handleLoadMore,
    searchPending,
    searchHasMore,
    selectedIds,
    selectedCount,
    allSelected,
    setSelectedIds,
    setDetailUser,
    processingId,
    blockingId,
    adminToggleId,
    testerToggleId,
    isBulkProcessing,
    isExportingProgress,
    progressExportError,
    isSavingLimits,
    actionError,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    sortOption,
    setSortOption,
    currentPage: page,
    setCurrentPage,
    filteredUsers,
    paginatedUsers,
    totalPages,
    liveDetailUser,
    hasActiveFilters,
    clearFilters,
    getEmptyState,
    handleToggleNewsletter,
    handleToggleBlock,
    handleToggleAdmin,
    handleToggleTester,
    handleSaveLimits,
    handleSelect,
    handleSelectAll,
    handleOpenDetail,
    handleBulkSubscribe,
    handleBulkUnsubscribe,
    handleExportProgress,
  };
}
