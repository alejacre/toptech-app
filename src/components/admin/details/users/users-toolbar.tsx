'use client';

import { useTranslations } from 'next-intl';
import { m, AnimatePresence } from 'framer-motion';
import { collapsibleSection } from '@/lib/constants/animations';
import { Mail, MailX, Search, X, Download, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChipFilter } from '../../chip-filter';
import {
  MAX_PROGRESS_EXPORT_USERS,
  USER_SEARCH_RESULTS_MAX,
  STATUS_FILTER_OPTIONS,
  type StatusFilter,
  type ProgressExportError,
} from './types';

/** Phones show these chips; the rest sit in the "Filtrar" sheet. */
const QUICK_STATUS_FILTERS = ['all', 'vip', 'blocked'] as const;

export function UsersFilterBar({
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  filteredCount,
  loadedCount,
  allUsersLoaded,
  searchPending = false,
  searchHasMore = false,
}: {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (value: StatusFilter) => void;
  /** Rows left after the search and the chip; shown while searching. */
  filteredCount: number;
  /** Users loaded from the server so far. */
  loadedCount: number;
  /** Every user is loaded, so the chips cover them all. */
  allUsersLoaded: boolean;
  /** The server search for the current text has not answered yet. */
  searchPending?: boolean;
  /** More users start with the search than the server returned. */
  searchHasMore?: boolean;
}) {
  const t = useTranslations('admin.users');

  return (
    <div className="mb-4 space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          size="sm"
          type="text"
          aria-label={t('filters.searchPlaceholder')}
          placeholder={t('filters.searchPlaceholder')}
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="pl-10 pr-10"
        />
        {searchQuery && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => onSearchChange('')}
            aria-label={t('filters.clearSearch')}
            className="absolute right-1 top-1/2 -translate-y-1/2 hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      <ChipFilter<StatusFilter>
        aria-label={t('filters.sheetTitle')}
        options={STATUS_FILTER_OPTIONS.map((option) => ({
          value: option,
          label: t(`filters.${option}`),
        }))}
        value={statusFilter}
        onChange={onStatusFilterChange}
        quickValues={QUICK_STATUS_FILTERS}
        sheetTitle={t('filters.sheetTitle')}
      />

      {searchQuery && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {searchPending ? t('search.pending') : t('count.matches', { count: filteredCount })}
        </p>
      )}
      {searchQuery && searchHasMore && (
        <p className="text-xs text-muted-foreground">{t('search.capped', { max: USER_SEARCH_RESULTS_MAX })}</p>
      )}
      {!allUsersLoaded && <p className="text-xs text-muted-foreground">{t('loading.scope', { count: loadedCount })}</p>}
    </div>
  );
}

/** Brings in the next batch of older users while the server has more. */
export function UsersLoadMore({
  canLoadMore,
  isLoadingMore,
  onLoadMore,
}: {
  canLoadMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
}) {
  const t = useTranslations('admin.users.loading');
  if (!canLoadMore && !isLoadingMore) return null;

  return (
    <div className="mt-4 flex justify-center">
      <Button type="button" variant="outline" size="sm" disabled={isLoadingMore} onClick={onLoadMore}>
        {isLoadingMore && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
        {isLoadingMore ? t('loadingMore') : t('loadMore')}
      </Button>
    </div>
  );
}

export function BulkActionsToolbar({
  selectedCount,
  isProcessing,
  onSubscribe,
  onUnsubscribe,
  onExportProgress,
  isExportingProgress,
  progressExportError,
  onCancel,
}: {
  selectedCount: number;
  isProcessing: boolean;
  onSubscribe: () => void;
  onUnsubscribe: () => void;
  onExportProgress: () => void;
  isExportingProgress: boolean;
  progressExportError: ProgressExportError | null;
  onCancel: () => void;
}) {
  const t = useTranslations('admin.users.bulk');
  const overLimit = selectedCount > MAX_PROGRESS_EXPORT_USERS;

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <m.div {...collapsibleSection} className="mb-4 p-3 rounded-lg bg-accent/10 border border-accent/20">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-sm text-foreground">{t('selected', { count: selectedCount })}</span>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* Outline: the page's filled action is "Add VIP" in the header. */}
              <Button
                size="xs"
                variant="outline"
                onClick={onExportProgress}
                disabled={isProcessing || isExportingProgress || overLimit}
                title={overLimit ? t('exportLimitTitle', { max: MAX_PROGRESS_EXPORT_USERS }) : undefined}
              >
                <Download className="size-3 mr-1" />
                {isExportingProgress ? t('exporting') : t('exportProgress')}
              </Button>
              <Button size="xs" variant="outline" onClick={onSubscribe} disabled={isProcessing}>
                <Mail className="size-3 mr-1" /> {t('subscribe')}
              </Button>
              <Button size="xs" variant="outline" onClick={onUnsubscribe} disabled={isProcessing}>
                <MailX className="size-3 mr-1" /> {t('unsubscribe')}
              </Button>
              <Button
                variant="link"
                size="xs"
                onClick={onCancel}
                className="text-muted-foreground hover:text-foreground ml-1"
              >
                {t('cancel')}
              </Button>
            </div>
          </div>
          {overLimit && (
            <p className="mt-2 text-xs text-warning">{t('exportLimitHint', { max: MAX_PROGRESS_EXPORT_USERS })}</p>
          )}
          {progressExportError && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {t(`exportError.${progressExportError}`)}
            </p>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
}
