'use client';

import { useTranslations } from 'next-intl';
import { User } from 'lucide-react';
import { useUsersAdmin } from './users/use-users-admin';
import { UsersFilterBar, BulkActionsToolbar, UsersLoadMore } from './users/users-toolbar';
import { UsersTable } from './users/users-table';
import { UserDetailModal } from './users/user-detail-modal';
import { AdminListSkeleton } from '@/components/admin/admin-list-skeleton';
import { EmptyState } from '@/components/shared/empty-state';
import { ErrorAlert } from '@/components/shared/error-alert';

export function UsersDetail() {
  const t = useTranslations('admin.users');
  const {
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
    currentPage,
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
  } = useUsersAdmin();

  if (users === undefined) {
    return <AdminListSkeleton />;
  }

  if (users.length === 0) {
    return <EmptyState icon={User} message={t('empty.noUsers')} />;
  }

  const actionErrorMessage = actionError ? t(`errors.${actionError}`) : null;

  return (
    <>
      {/* The open detail shows the error itself, above the overlay. */}
      {actionErrorMessage && !liveDetailUser && <ErrorAlert message={actionErrorMessage} className="mb-4" />}

      <UsersFilterBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        filteredCount={filteredUsers.length}
        loadedCount={users.length}
        allUsersLoaded={allUsersLoaded}
        searchPending={searchPending}
        searchHasMore={searchHasMore}
      />

      <BulkActionsToolbar
        selectedCount={selectedCount}
        isProcessing={isBulkProcessing}
        onSubscribe={handleBulkSubscribe}
        onUnsubscribe={handleBulkUnsubscribe}
        onExportProgress={handleExportProgress}
        isExportingProgress={isExportingProgress}
        progressExportError={progressExportError}
        onCancel={() => setSelectedIds(new Set())}
      />

      <UsersTable
        paginatedUsers={paginatedUsers}
        allSelected={allSelected}
        selectedIds={selectedIds}
        onSelect={handleSelect}
        onSelectAll={handleSelectAll}
        onOpenDetail={handleOpenDetail}
        emptyState={getEmptyState()}
        hasActiveFilters={hasActiveFilters}
        clearFilters={clearFilters}
        currentPage={currentPage}
        totalPages={totalPages}
        onPageChange={setCurrentPage}
        sortOption={sortOption}
        onSortChange={setSortOption}
      />

      <UsersLoadMore canLoadMore={canLoadMore} isLoadingMore={isLoadingMore} onLoadMore={handleLoadMore} />

      {/* User Detail Modal */}
      {liveDetailUser && (
        <UserDetailModal
          user={liveDetailUser}
          onClose={() => setDetailUser(null)}
          onToggleAdmin={() => handleToggleAdmin(liveDetailUser)}
          onToggleTester={() => handleToggleTester(liveDetailUser)}
          onToggleBlock={() => handleToggleBlock(liveDetailUser)}
          onToggleNewsletter={() => handleToggleNewsletter(liveDetailUser.email, liveDetailUser.newsletterStatus)}
          onSaveLimits={handleSaveLimits}
          isTogglingAdmin={adminToggleId === liveDetailUser.id}
          isTogglingTester={testerToggleId === liveDetailUser.id}
          isTogglingBlock={blockingId === liveDetailUser.id}
          isTogglingNewsletter={processingId === liveDetailUser.email}
          isSavingLimits={isSavingLimits}
          errorMessage={actionErrorMessage}
        />
      )}
    </>
  );
}
