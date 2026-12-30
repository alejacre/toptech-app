'use client';

import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useAction } from 'convex/react';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { dateInputToTimestamp } from '@/lib/b2b/dates';
import { rankAttentionStatus, sortRows, type SortAccessors, type SortState } from '@/lib/b2b/table-controls';
import { getIntlLocale } from '@/lib/utils/locale';
import { B2BField, B2B_FORM_INPUT_CLASS } from './b2b-ui';
import { B2BStatusBadge } from './status-badge';

const REPORT_PAGE_SIZE = 25;

type ProgressReport = FunctionReturnType<typeof api.cohorts.getProgressReport>;
type ProgressReportArgs = FunctionArgs<typeof api.cohorts.getProgressReport>;
type ProgressFilters = NonNullable<ProgressReportArgs['filters']>;
type ProgressRow = ProgressReport['rows'][number];
type MetricsCompleteness = ProgressReport['dataCompleteness']['scannedStudentMetrics'];
type LoadState = 'idle' | 'loading' | 'error' | 'loaded';

type ProgressRequest = {
  cursor?: string;
  filters: ProgressFilters;
  append: boolean;
};

type ProgressSortKey = 'attention' | 'activity' | 'email';

/** Client-side presentation order only; never changes which rows the server released. */
const PROGRESS_SORTS: Record<ProgressSortKey, SortState<ProgressSortKey>> = {
  attention: { key: 'attention', direction: 'asc' },
  activity: { key: 'activity', direction: 'desc' },
  email: { key: 'email', direction: 'asc' },
};
const PROGRESS_SORT_ACCESSORS: SortAccessors<ProgressRow, ProgressSortKey> = {
  attention: (row) => rankAttentionStatus(row.attention.status),
  activity: (row) => row.lastActivityAt,
  email: (row) => row.email,
};
const PROGRESS_SORT_OPTIONS: ProgressSortKey[] = ['attention', 'activity', 'email'];

type EnrollmentFilter = NonNullable<ProgressFilters['enrollmentStatus']>;
type AttentionFilter = NonNullable<ProgressFilters['attention']>;
type CompletenessFilter = NonNullable<ProgressFilters['dataCompleteness']>;

const isEnrollmentFilter = oneOf<EnrollmentFilter>(['active', 'completed']);
const isAttentionFilter = oneOf<AttentionFilter>(['all', 'needs_attention', 'on_track', 'unknown']);
const isCompletenessFilter = oneOf<CompletenessFilter>(['all', 'complete', 'truncated']);
const isDateFilter = (value: string): value is string =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

function combineScannedCompleteness(pages: ProgressReport[]): MetricsCompleteness {
  const values = pages.map((page) => page.dataCompleteness.scannedStudentMetrics);
  if (values.includes('withheld')) return 'withheld';
  if (values.includes('incomplete')) return 'incomplete';
  if (values.includes('truncated')) return 'truncated';
  if (values.every((value) => value === 'empty')) return 'empty';
  return 'complete';
}

function combineReturnedCompleteness(pages: ProgressReport[], rowCount: number): MetricsCompleteness {
  const values = pages.map((page) => page.dataCompleteness.returnedStudentMetrics);
  if (values.includes('withheld')) return 'withheld';
  if (rowCount === 0) return 'empty';
  if (values.includes('incomplete')) return 'incomplete';
  if (values.includes('truncated')) return 'truncated';
  return 'complete';
}

function summarizePages(pages: ProgressReport[]) {
  const latest = pages[pages.length - 1];
  const rows = pages.flatMap((page) => page.rows);
  const visibilityValues = pages.map((page) => page.access.progressVisibility);
  const progressVisibility = visibilityValues.every((value) => value === 'full')
    ? ('full' as const)
    : visibilityValues.every((value) => value === 'none')
      ? ('none' as const)
      : ('partial' as const);

  return {
    rows,
    access: {
      consentPolicy: latest.access.consentPolicy,
      progressVisibility,
      metricScope: latest.access.metricScope,
      auditedStudentReads: pages.reduce((total, page) => total + page.access.auditedStudentReads, 0),
    },
    page: {
      scannedCount: pages.reduce((total, page) => total + page.page.scannedCount, 0),
      eligibleCount: pages.reduce((total, page) => total + page.page.eligibleCount, 0),
      returnedCount: rows.length,
      isDone: latest.page.isDone,
      continueCursor: latest.page.continueCursor,
    },
    exclusions: {
      unlinkedEnrollments: pages.reduce((total, page) => total + page.exclusions.unlinkedEnrollments, 0),
      inactiveStudentMemberships: pages.reduce((total, page) => total + page.exclusions.inactiveStudentMemberships, 0),
      missingUsers: pages.reduce((total, page) => total + page.exclusions.missingUsers, 0),
      consentRequired: pages.reduce((total, page) => total + page.exclusions.consentRequired, 0),
      consentIneligible: pages.reduce((total, page) => total + page.exclusions.consentIneligible, 0),
    },
    dataCompleteness: {
      cohortPage: latest.page.isDone ? ('complete' as const) : ('partial' as const),
      scannedStudentMetrics: combineScannedCompleteness(pages),
      returnedStudentMetrics: combineReturnedCompleteness(pages, rows.length),
    },
  };
}

type ProgressSummary = ReturnType<typeof summarizePages>;

export function CohortProgressReport({ cohortId }: { cohortId: Id<'cohorts'> }) {
  const t = useTranslations('b2b.progress');
  const getProgressReport = useAction(api.cohorts.getProgressReport);
  const requestInFlight = useRef(false);
  // A shared link fills the filters in; the audited read still waits for the button.
  const [enrollmentStatus, setEnrollmentStatus] = useQueryParam<EnrollmentFilter>(
    'enrollment',
    'active',
    isEnrollmentFilter,
  );
  const [attention, setAttention] = useQueryParam<AttentionFilter>('attention', 'all', isAttentionFilter);
  const [dataCompleteness, setDataCompleteness] = useQueryParam<CompletenessFilter>(
    'activity',
    'all',
    isCompletenessFilter,
  );
  const [inactiveBefore, setInactiveBefore] = useQueryParam<string>('inactiveBefore', '', isDateFilter);
  const [activeFilters, setActiveFilters] = useState<ProgressFilters | null>(null);
  const [pages, setPages] = useState<ProgressReport[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('idle');
  const [failedRequest, setFailedRequest] = useState<ProgressRequest | null>(null);

  async function loadPage(request: ProgressRequest): Promise<void> {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setLoadState('loading');
    setFailedRequest(null);
    setActiveFilters(request.filters);
    if (!request.append) setPages([]);

    try {
      const report = await getProgressReport({
        cohortId,
        limit: REPORT_PAGE_SIZE,
        filters: request.filters,
        ...(request.cursor ? { cursor: request.cursor } : {}),
      });
      setPages((current) => (request.append ? [...current, report] : [report]));
      setLoadState('loaded');
    } catch {
      setFailedRequest(request);
      setLoadState('error');
    } finally {
      requestInFlight.current = false;
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const filters: ProgressFilters = {
      enrollmentStatus,
      attention,
      dataCompleteness,
      ...(inactiveBefore ? { inactiveBefore: dateInputToTimestamp(inactiveBefore) } : {}),
    };
    void loadPage({ filters, append: false });
  }

  const summary = pages.length > 0 ? summarizePages(pages) : null;
  const loadingInitial = loadState === 'loading' && pages.length === 0;
  const loadingNext = loadState === 'loading' && pages.length > 0;

  return (
    <section aria-labelledby="cohort-progress-heading">
      <h2 id="cohort-progress-heading" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>

      <form onSubmit={handleSubmit} className="mt-5 rounded-lg border border-border bg-card p-4">
        <fieldset
          disabled={loadState === 'loading'}
          className="grid gap-4 md:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto] xl:items-end"
        >
          <legend className="sr-only">{t('filters.legend')}</legend>
          <B2BField label={t('filters.enrollmentStatus')} htmlFor="progress-enrollment-status">
            <NativeSelect
              id="progress-enrollment-status"
              className={B2B_FORM_INPUT_CLASS}
              value={enrollmentStatus}
              onChange={(event) => setEnrollmentStatus(event.target.value as EnrollmentFilter)}
            >
              <option value="active">{t('enrollmentStatus.active')}</option>
              <option value="completed">{t('enrollmentStatus.completed')}</option>
            </NativeSelect>
          </B2BField>
          <B2BField label={t('filters.attention')} htmlFor="progress-attention">
            <NativeSelect
              id="progress-attention"
              className={B2B_FORM_INPUT_CLASS}
              value={attention}
              onChange={(event) => setAttention(event.target.value as AttentionFilter)}
            >
              <option value="all">{t('attention.all')}</option>
              <option value="needs_attention">{t('attention.needs_attention')}</option>
              <option value="on_track">{t('attention.on_track')}</option>
              <option value="unknown">{t('attention.unknown')}</option>
            </NativeSelect>
          </B2BField>
          <B2BField label={t('filters.dataCompleteness')} htmlFor="progress-completeness">
            <NativeSelect
              id="progress-completeness"
              className={B2B_FORM_INPUT_CLASS}
              value={dataCompleteness}
              onChange={(event) => setDataCompleteness(event.target.value as CompletenessFilter)}
            >
              <option value="all">{t('completeness.all')}</option>
              <option value="complete">{t('completeness.complete')}</option>
              <option value="truncated">{t('completeness.truncated')}</option>
            </NativeSelect>
          </B2BField>
          <B2BField label={t('filters.inactiveBefore')} htmlFor="progress-inactive-before">
            <Input
              id="progress-inactive-before"
              type="date"
              className={B2B_FORM_INPUT_CLASS}
              value={inactiveBefore}
              onChange={(event) => setInactiveBefore(event.target.value)}
            />
          </B2BField>
          {/* Outline: the cohort workspace's invite form owns the filled action. */}
          <Button type="submit" variant="outline" size="lg" disabled={loadState === 'loading'}>
            {loadState === 'loading' && <RefreshCw className="size-4 animate-spin" />}
            {loadState === 'loading' ? t('loading') : pages.length > 0 ? t('applyFilters') : t('load')}
          </Button>
        </fieldset>
      </form>

      {loadState === 'idle' && <p className="mt-3 text-xs text-muted-foreground">{t('idleDescription')}</p>}

      {loadingInitial && (
        <div
          role="status"
          aria-label={t('loading')}
          className="mt-5 h-48 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
        />
      )}

      {loadState === 'error' && failedRequest && (
        <div
          className="mt-5 flex flex-col gap-4 rounded-lg border border-destructive/30 bg-destructive/10 p-4 sm:flex-row sm:items-center sm:justify-between"
          role="alert"
        >
          <div>
            <h3 className="font-display font-bold text-foreground">{t('errorTitle')}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{t('errorDescription')}</p>
          </div>
          <Button type="button" variant="outline" onClick={() => void loadPage(failedRequest)}>
            <RefreshCw className="size-4" />
            {t('retry')}
          </Button>
        </div>
      )}

      {summary && (
        <ProgressResults
          summary={summary}
          loadingNext={loadingNext}
          onLoadMore={() => {
            if (!activeFilters || summary.page.isDone) return;
            void loadPage({
              cursor: summary.page.continueCursor,
              filters: activeFilters,
              append: true,
            });
          }}
        />
      )}
    </section>
  );
}

function ProgressResults({
  summary,
  loadingNext,
  onLoadMore,
}: {
  summary: ProgressSummary;
  loadingNext: boolean;
  onLoadMore: () => void;
}) {
  const t = useTranslations('b2b.progress');
  const locale = useLocale();
  const [sortKey, setSortKey] = useState<ProgressSortKey>('attention');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' }),
    [locale],
  );
  const sortedRows = useMemo(
    () => sortRows(summary.rows, PROGRESS_SORTS[sortKey], PROGRESS_SORT_ACCESSORS),
    [summary.rows, sortKey],
  );

  return (
    <div className="mt-5 space-y-5" aria-live="polite">
      <p role="note" className="text-sm text-muted-foreground">
        {t(`metricScope.${summary.access.metricScope}`)}
      </p>

      <section aria-labelledby="progress-rows-heading">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <h3 id="progress-rows-heading" className="font-display font-bold text-foreground">
            {t('rows.title')}
          </h3>
          {summary.rows.length > 1 && (
            <div className="w-full sm:w-56">
              <B2BField label={t('rows.sortLabel')} htmlFor="progress-rows-sort">
                <NativeSelect
                  id="progress-rows-sort"
                  className={B2B_FORM_INPUT_CLASS}
                  value={sortKey}
                  onChange={(event) => setSortKey(event.target.value as ProgressSortKey)}
                >
                  {PROGRESS_SORT_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {t(`rows.sort.${option}`)}
                    </option>
                  ))}
                </NativeSelect>
              </B2BField>
            </div>
          )}
        </div>

        {summary.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {summary.page.isDone ? t('rows.emptyDescription') : t('rows.emptyContinueDescription')}
          </p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {sortedRows.map((row) => (
              <ProgressStudentRow key={row.enrollmentId} row={row} dateFormatter={dateFormatter} />
            ))}
          </div>
        )}
      </section>

      {!summary.page.isDone && (
        <Button type="button" variant="outline" disabled={loadingNext} onClick={onLoadMore}>
          {loadingNext && <RefreshCw className="size-4 animate-spin" />}
          {loadingNext ? t('pagination.loading') : t('pagination.loadMore')}
        </Button>
      )}

      <div>
        <Button
          type="button"
          variant="ghost"
          className="-ml-3"
          aria-expanded={detailsOpen}
          aria-controls="progress-report-details"
          onClick={() => setDetailsOpen((open) => !open)}
        >
          {t(detailsOpen ? 'details.toggleHide' : 'details.toggleShow')}
          {detailsOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </Button>
        <div id="progress-report-details" hidden={!detailsOpen} className="mt-3">
          <div className="grid gap-x-12 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
            <ReportDetails title={t('summary.title')}>
              <DetailRow
                label={t('summary.consentPolicy')}
                value={t(`consentPolicy.${summary.access.consentPolicy}`)}
              />
              <DetailRow label={t('summary.visibility')} value={t(`visibility.${summary.access.progressVisibility}`)} />
              <DetailRow label={t('summary.audit')} value={summary.access.auditedStudentReads} />
              <DetailRow label={t('summary.loaded')} value={summary.page.returnedCount} />
              <DetailRow label={t('summary.scanned')} value={summary.page.scannedCount} />
              <DetailRow label={t('summary.eligible')} value={summary.page.eligibleCount} />
            </ReportDetails>

            <ReportDetails title={t('exclusions.title')}>
              <DetailRow label={t('exclusions.unlinkedEnrollments')} value={summary.exclusions.unlinkedEnrollments} />
              <DetailRow
                label={t('exclusions.inactiveStudentMemberships')}
                value={summary.exclusions.inactiveStudentMemberships}
              />
              <DetailRow label={t('exclusions.missingUsers')} value={summary.exclusions.missingUsers} />
              <DetailRow label={t('exclusions.consentRequired')} value={summary.exclusions.consentRequired} />
              <DetailRow label={t('exclusions.consentIneligible')} value={summary.exclusions.consentIneligible} />
            </ReportDetails>

            <ReportDetails title={t('completeness.title')}>
              <DetailRow
                label={t('completeness.cohortPage')}
                value={t(`completeness.${summary.dataCompleteness.cohortPage}`)}
              />
              <DetailRow
                label={t('completeness.scannedStudentMetrics')}
                value={t(`completeness.${summary.dataCompleteness.scannedStudentMetrics}`)}
              />
              <DetailRow
                label={t('completeness.returnedStudentMetrics')}
                value={t(`completeness.${summary.dataCompleteness.returnedStudentMetrics}`)}
              />
            </ReportDetails>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReportDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-3 text-sm font-bold text-foreground">{title}</h4>
      <dl className="space-y-2 text-sm">{children}</dl>
    </section>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-normal text-foreground">{value}</dd>
    </div>
  );
}

function ProgressStudentRow({ row, dateFormatter }: { row: ProgressRow; dateFormatter: Intl.DateTimeFormat }) {
  const t = useTranslations('b2b.progress');
  const headingId = `progress-student-${row.enrollmentId}`;
  const formatTimestamp = (timestamp: number | null) =>
    timestamp === null ? t('rows.notAvailable') : dateFormatter.format(timestamp);

  return (
    <article aria-labelledby={headingId} className="p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h4 id={headingId} className="truncate font-normal text-foreground">
            {row.email ?? t('rows.emailUnavailable')}
          </h4>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('rows.enrolledAt', { date: formatTimestamp(row.enrolledAt) })}
          </p>
        </div>
        {/* On track with complete data is the ordinary case and shows nothing. */}
        <div className="flex flex-wrap items-center gap-3">
          {row.attention.status !== 'on_track' && (
            <B2BStatusBadge
              label={t(`attention.${row.attention.status}`)}
              tone={row.attention.status === 'needs_attention' ? 'warning' : 'neutral'}
            />
          )}
          {row.dataCompleteness !== 'complete' && <B2BStatusBadge label={t(`completeness.${row.dataCompleteness}`)} />}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
        <Metric label={t('rows.onboarding')} value={t(`onboardingStatus.${row.onboardingStatus}`)} />
        <Metric label={t('rows.activation')} value={t(`activationStatus.${row.activationStatus}`)} />
        <Metric label={t('rows.lastActivity')} value={formatTimestamp(row.lastActivityAt)} />
        <Metric label={t('rows.cvReviews')} value={row.cv.count} />
        <Metric label={t('rows.linkedinReviews')} value={row.linkedin.count} />
        <Metric
          label={t('rows.applications')}
          value={t('rows.applicationsValue', { total: row.applications.total, active: row.applications.active })}
        />
        <Metric label={t('rows.prepared')} value={row.preparation.jobsWithPreparation} />
        <Metric label={t('rows.fullyPrepared')} value={row.preparation.fullyPreparedJobs} />
        <Metric label={t('rows.nextStep')} value={t(`nextStep.${row.nextStep}`)} />
      </dl>

      {row.attention.reasons.length > 0 && (
        <p className="mt-4 text-xs text-muted-foreground">
          {t('rows.attentionReasons')}:{' '}
          {row.attention.reasons.map((reason) => t(`attentionReason.${reason}`)).join(', ')}
        </p>
      )}
    </article>
  );
}

function Metric({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{value}</dd>
    </div>
  );
}
