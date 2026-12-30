'use client';

import { useId, useMemo, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getIntlLocale } from '@/lib/utils/locale';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/select';
import { SegmentedControl } from '@/components/admin/segmented-control';
import { ChipFilter } from '@/components/admin/chip-filter';
import { AdminListWrapper } from './admin-list-wrapper';
import { messageSnippet } from './message-snippet';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { ErrorAlert } from '@/components/shared/error-alert';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { AdminSearchInput } from '../admin-search-input';
import { MetaLine } from '../meta-line';
import { RowOverflowMenu } from '../row-overflow-menu';
import { StatusSelect } from '../status-pill';

type FeedbackStatus = 'new' | 'reviewed' | 'archived';

const FEEDBACK_STATUSES: FeedbackStatus[] = ['new', 'reviewed', 'archived'];
type FeedbackFeature = 'cvRoast' | 'salaryRadar' | 'brandBoost' | 'resumeBuilder' | 'general';
type FeatureFilter = 'all' | FeedbackFeature;
type StatusFilter = 'all' | FeedbackStatus;

/** What needs reading first, what was read, what was put away, and everything. */
const STATUS_FILTER_OPTIONS: StatusFilter[] = ['new', 'reviewed', 'archived', 'all'];
type SortOption = 'newest' | 'oldest';
const SORT_OPTIONS: SortOption[] = ['newest', 'oldest'];
const FEATURE_FILTER_OPTIONS: FeatureFilter[] = [
  'all',
  'cvRoast',
  'salaryRadar',
  'brandBoost',
  'resumeBuilder',
  'general',
];
const isStatusFilter = oneOf(STATUS_FILTER_OPTIONS);
const isFeatureFilter = oneOf(FEATURE_FILTER_OPTIONS);
const isSort = oneOf(SORT_OPTIONS);
/** The chips that fit one phone row; the sheet lists every tool. */
const QUICK_FEATURE_FILTERS = ['all', 'cvRoast', 'general'] as const;

const ITEMS_PER_PAGE = 10;

type FeedbackItem = FunctionReturnType<typeof api.feedback.list>[number];

const pagePath = (url: string) => url.replace(/^https?:\/\/[^/]+/, '') || '/';

/** Messages past this length or line count start clamped to three lines. */
const CLAMP_CHARS = 240;
const CLAMP_LINES = 3;

/** A report's message, clamped to three lines with "Ver más" when it is long. */
function FeedbackMessage({ message }: { message: string }) {
  const t = useTranslations('admin.feedback');
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const long = message.length > CLAMP_CHARS || message.split('\n').length > CLAMP_LINES;
  const clamped = long && !expanded;

  return (
    <>
      <p
        id={id}
        className={cn('whitespace-pre-wrap text-sm leading-relaxed text-foreground', clamped && 'line-clamp-3')}
      >
        {message}
      </p>
      {long && (
        <Button
          variant="link"
          size="sm"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((open) => !open)}
        >
          {t(expanded ? 'showLess' : 'showMore')}
        </Button>
      )}
    </>
  );
}

export function FeedbackDetail() {
  const t = useTranslations('admin.feedback');
  const tCommon = useTranslations('admin.common');
  const locale = useLocale();
  const feedback = useQuery(api.feedback.list, {});
  const updateStatus = useMutation(api.feedback.updateStatus);
  const deleteFeedback = useMutation(api.feedback.remove);

  const [featureFilter, setFeatureFilterState] = useQueryParam<FeatureFilter>('tool', 'all', isFeatureFilter);
  const [statusFilter, setStatusFilterState] = useQueryParam<StatusFilter>('status', 'new', isStatusFilter);
  const [searchQuery, setSearchQueryState] = useState('');
  const [sortOption, setSortOptionState] = useQueryParam<SortOption>('sort', 'newest', isSort);
  const [currentPage, setCurrentPage] = useState(1);
  const [pendingDelete, setPendingDelete] = useState<Id<'feedback'> | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(getIntlLocale(locale), {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [locale],
  );

  // Each card's select names its report: the sender, else the message, else the date.
  const statusAria = (item: { email?: string; message: string; createdAt: number }) => {
    if (item.email) return t('statusAria', { kind: 'email', label: item.email });
    const snippet = messageSnippet(item.message);
    if (snippet) return t('statusAria', { kind: 'message', label: snippet });
    return t('statusAria', { kind: 'date', label: dateFormatter.format(new Date(item.createdAt)) });
  };
  // The "…" menu names its report the same way, so every row's menu has its own name.
  const menuLabel = (item: { email?: string; message: string; createdAt: number }) =>
    tCommon('moreActions', {
      name: item.email || messageSnippet(item.message) || dateFormatter.format(new Date(item.createdAt)),
    });
  const statusLabel = (status: StatusFilter) => (status === 'all' ? tCommon('all') : tCommon(`statuses.${status}`));
  const featureLabel = (feature: FeedbackFeature) => tCommon(`features.${feature}`);

  // Every filter change goes back to the first page.
  const setFeatureFilter = (value: FeatureFilter) => {
    setFeatureFilterState(value);
    setCurrentPage(1);
  };
  const setStatusFilter = (value: StatusFilter) => {
    setStatusFilterState(value);
    setCurrentPage(1);
  };
  const setSearchQuery = (value: string) => {
    setSearchQueryState(value);
    setCurrentPage(1);
  };
  const setSortOption = (value: SortOption) => {
    setSortOptionState(value);
    setCurrentPage(1);
  };

  const clearFilters = () => {
    setFeatureFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  const handleStatusChange = async (feedbackId: Id<'feedback'>, newStatus: FeedbackStatus) => {
    setUpdateFailed(false);
    try {
      await updateStatus({ feedbackId, status: newStatus });
    } catch {
      setUpdateFailed(true);
    }
  };

  return (
    <>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (open) return;
          setPendingDelete(null);
          setDeleteFailed(false);
        }}
        title={t('deleteTitle')}
        description={t('deleteDescription')}
        onConfirm={async () => {
          if (!pendingDelete) return;
          setDeleteFailed(false);
          try {
            await deleteFeedback({ feedbackId: pendingDelete });
          } catch (error) {
            setDeleteFailed(true);
            // Rethrown so the dialog stays open instead of closing as if the delete had worked.
            throw error;
          }
        }}
        keepOpenOnError
        error={deleteFailed ? t('errors.delete') : null}
      />
      {updateFailed && <ErrorAlert message={t('errors.update')} className="mb-4" />}
      <div className="mb-3 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <SegmentedControl<StatusFilter>
            variant="chips"
            aria-label={tCommon('statusFilter')}
            options={STATUS_FILTER_OPTIONS.map((status) => ({
              value: status,
              label: statusLabel(status),
            }))}
            value={statusFilter}
            onChange={setStatusFilter}
          />
          <div className="flex gap-2">
            <AdminSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              label={tCommon('search')}
              placeholder={t('searchPlaceholder')}
              className="min-w-0 flex-1 sm:w-72 sm:flex-none"
            />
            <NativeSelect
              size="sm"
              aria-label={t('sort.label')}
              value={sortOption}
              onChange={(event) => setSortOption(event.target.value as SortOption)}
              className="w-auto"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {t(`sort.${option}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <ChipFilter<FeatureFilter>
          aria-label={tCommon('featureFilter')}
          options={FEATURE_FILTER_OPTIONS.map((feature) => ({
            value: feature,
            label: feature === 'all' ? t('filters.allFeatures') : featureLabel(feature),
          }))}
          value={featureFilter}
          onChange={setFeatureFilter}
          quickValues={QUICK_FEATURE_FILTERS}
          sheetTitle={t('filters.featureSheetTitle')}
        />
      </div>
      <AdminListWrapper data={feedback} emptyMessage={t('empty')}>
        {(items) => {
          const query = searchQuery.trim().toLowerCase();
          const matchesSearch = (item: FeedbackItem) =>
            !query ||
            [item.message, item.email, pagePath(item.pageUrl)].some((text) => text?.toLowerCase().includes(query));
          const matchesFeature = (item: FeedbackItem, feature: FeatureFilter) =>
            feature === 'all' || (item.feature ?? 'general') === feature;
          const matchesStatus = (item: FeedbackItem, status: StatusFilter) =>
            status === 'all' || item.status === status;

          const filteredItems = items
            .filter(
              (item) => matchesSearch(item) && matchesFeature(item, featureFilter) && matchesStatus(item, statusFilter),
            )
            .sort((a, b) => (sortOption === 'newest' ? b.createdAt - a.createdAt : a.createdAt - b.createdAt));

          const totalPages = Math.ceil(filteredItems.length / ITEMS_PER_PAGE);
          // A delete or a live update can remove the open page; show the last one that still exists.
          const page = Math.min(currentPage, Math.max(totalPages, 1));
          const paginatedItems = filteredItems.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

          const hasActiveFilters = featureFilter !== 'all' || statusFilter !== 'all' || query !== '';

          return (
            <div className="space-y-3">
              {paginatedItems.length === 0 ? (
                <div className="rounded-lg border border-border bg-card px-4 py-10 text-center">
                  <p className="text-sm text-muted-foreground">
                    {query ? t('noResultsForQuery', { query: searchQuery.trim() }) : t('noResultsWithFilters')}
                  </p>
                  {hasActiveFilters && (
                    <Button variant="outline" size="sm" onClick={clearFilters} className="mt-3">
                      {tCommon('clearFilters')}
                    </Button>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                  {paginatedItems.map((item) => {
                    const status = item.status as FeedbackStatus;
                    return (
                      // Phones: the status sits under the message, so the text keeps the full width.
                      <li key={item._id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:gap-3">
                        <div className="min-w-0 flex-1">
                          <FeedbackMessage message={item.message} />
                          <MetaLine
                            className="mt-1"
                            items={[
                              featureFilter === 'all' && featureLabel(item.feature ?? 'general'),
                              item.email,
                              pagePath(item.pageUrl),
                              dateFormatter.format(new Date(item.createdAt)),
                            ]}
                          />
                        </div>
                        <div className="flex shrink-0 items-center justify-between gap-1 sm:items-start sm:justify-start">
                          <StatusSelect
                            value={status}
                            aria-label={statusAria(item)}
                            onChange={(e) => handleStatusChange(item._id, e.target.value as FeedbackStatus)}
                          >
                            {FEEDBACK_STATUSES.map((option) => (
                              <option key={option} value={option}>
                                {statusLabel(option)}
                              </option>
                            ))}
                          </StatusSelect>
                          <RowOverflowMenu
                            label={menuLabel(item)}
                            actions={[
                              {
                                label: tCommon('delete'),
                                destructive: true,
                                onSelect: () => {
                                  setDeleteFailed(false);
                                  setPendingDelete(item._id);
                                },
                              },
                            ]}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    onClick={() => setCurrentPage(Math.max(1, page - 1))}
                    disabled={page === 1}
                    aria-label={t('pagination.previous')}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <span className="min-w-[60px] text-center text-sm text-muted-foreground">
                    {t('pagination.page', { current: page, total: totalPages })}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    onClick={() => setCurrentPage(Math.min(totalPages, page + 1))}
                    disabled={page === totalPages}
                    aria-label={t('pagination.next')}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              )}
            </div>
          );
        }}
      </AdminListWrapper>
    </>
  );
}
