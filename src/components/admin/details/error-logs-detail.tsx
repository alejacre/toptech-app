'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import { ChevronRight } from 'lucide-react';
import { AdminListWrapper } from './admin-list-wrapper';
import { messageSnippet } from './message-snippet';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { ErrorAlert } from '@/components/shared/error-alert';
import { SegmentedControl } from '@/components/admin/segmented-control';
import { Button } from '@/components/ui/button';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { AdminSearchInput } from '../admin-search-input';
import { MetaLine } from '../meta-line';
import { RowOverflowMenu } from '../row-overflow-menu';
import { StatusSelect } from '../status-pill';

/** Feature ids with a label under admin.common.features; unknown ids render raw. */
const KNOWN_FEATURES = new Set([
  'cvRoast',
  'salary',
  'linkedin',
  'mockInterview',
  'coverLetter',
  'resumeBuilder',
  'jobTracker',
  'global',
  'dashboard',
  'profile',
  'auth',
  'admin',
]);

/** Phase ids with a label under admin.errorLogs.phases; unknown ids render raw. */
const KNOWN_PHASES = new Set([
  'init',
  'pdf_parse',
  'image_extract',
  'api_call',
  'response_parse',
  'render',
  'salary_analysis',
  'analysis',
  'followup_generation',
  'cover_letter_generation',
  'questions_generation',
  'resume_generation',
  'job_extraction',
]);

const FEATURE_FILTER_OPTIONS = ['all', 'cvRoast', 'salary', 'linkedin'] as const;
type FeatureFilter = (typeof FEATURE_FILTER_OPTIONS)[number];

type ErrorStatus = 'new' | 'reviewed' | 'resolved';
const ERROR_STATUSES: ErrorStatus[] = ['new', 'reviewed', 'resolved'];
type StatusFilter = 'all' | ErrorStatus;
const STATUS_FILTER_OPTIONS: StatusFilter[] = ['new', 'reviewed', 'resolved', 'all'];

const isStatusFilter = oneOf(STATUS_FILTER_OPTIONS);
const isFeatureFilter = oneOf(FEATURE_FILTER_OPTIONS);

/** Rows shown at first and added by each "Ver más". */
const ROWS_STEP = 25;

const pagePath = (url: string) => url.replace(/^https?:\/\/[^/]+/, '') || '/';

/** Titled block of the error details sheet. */
function DetailSection({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={cn('space-y-1 text-xs', className)}>
      <h3 className="text-sm font-bold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** Label and value pairs; pairs without a value are skipped. */
function DetailFacts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      {items.map(([label, value]) =>
        value ? (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="wrap-anywhere text-foreground">{value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

export function ErrorLogsDetail() {
  const t = useTranslations('admin.errorLogs');
  const tCommon = useTranslations('admin.common');
  const locale = useLocale();
  const [featureFilter, setFeatureFilter] = useQueryParam<FeatureFilter>('tool', 'all', isFeatureFilter);
  const [statusFilter, setStatusFilter] = useQueryParam<StatusFilter>('status', 'new', isStatusFilter);
  const [rows, setRows] = useState(ROWS_STEP);
  const [search, setSearch] = useState('');
  const [detailsId, setDetailsId] = useState<Id<'errorLogs'> | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Id<'errorLogs'> | null>(null);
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

  const featureLabel = (feature: string) => (KNOWN_FEATURES.has(feature) ? tCommon(`features.${feature}`) : feature);
  const phaseLabel = (phase: string) => (KNOWN_PHASES.has(phase) ? t(`phases.${phase}`) : phase);
  const statusLabel = (status: StatusFilter) => (status === 'all' ? tCommon('all') : tCommon(`statuses.${status}`));
  const kb = (bytes: number | undefined) => Math.round((bytes || 0) / 1024);

  const logs = useQuery(api.errorLogs.list, {
    feature: featureFilter === 'all' ? undefined : featureFilter,
    status: statusFilter === 'all' ? undefined : statusFilter,
  });
  const updateStatus = useMutation(api.errorLogs.updateStatus);
  const deleteLog = useMutation(api.errorLogs.remove);

  const query = search.trim().toLowerCase();
  const visible = logs?.filter(
    (log) => !query || [log.errorMessage, pagePath(log.pageUrl)].some((text) => text.toLowerCase().includes(query)),
  );
  // Kept after closing so the sheet keeps its content while it slides out.
  const details = logs?.find((log) => log._id === detailsId);

  const handleStatusChange = async (errorId: Id<'errorLogs'>, newStatus: ErrorStatus) => {
    setUpdateFailed(false);
    try {
      await updateStatus({ errorId, status: newStatus });
    } catch {
      setUpdateFailed(true);
    }
  };

  const askDelete = (errorId: Id<'errorLogs'>) => {
    setDeleteFailed(false);
    setPendingDelete(errorId);
  };

  return (
    <div className="space-y-3">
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
            await deleteLog({ errorId: pendingDelete });
          } catch (error) {
            setDeleteFailed(true);
            // Rethrown so the dialog stays open instead of closing as if the delete had worked.
            throw error;
          }
        }}
        keepOpenOnError
        error={deleteFailed ? t('errors.delete') : null}
      />
      {updateFailed && <ErrorAlert message={t('errors.update')} />}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl<StatusFilter>
          variant="chips"
          aria-label={tCommon('statusFilter')}
          options={STATUS_FILTER_OPTIONS.map((status) => ({ value: status, label: statusLabel(status) }))}
          value={statusFilter}
          onChange={setStatusFilter}
        />
        <AdminSearchInput
          value={search}
          onChange={setSearch}
          label={tCommon('search')}
          placeholder={t('searchPlaceholder')}
          className="sm:w-72"
        />
      </div>
      <SegmentedControl<FeatureFilter>
        variant="chips"
        aria-label={tCommon('featureFilter')}
        options={FEATURE_FILTER_OPTIONS.map((feature) => ({
          value: feature,
          label: feature === 'all' ? t('filters.allFeatures') : tCommon(`features.${feature}`),
        }))}
        value={featureFilter}
        onChange={setFeatureFilter}
      />

      <AdminListWrapper data={visible} emptyMessage={t('empty')}>
        {(items) => (
          <>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {items.slice(0, rows).map((log) => {
                const status = log.status as ErrorStatus;
                return (
                  <li
                    key={log._id}
                    className="relative flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/40 sm:flex-row sm:gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      {/* The button covers the whole row; the status and the menu sit above it. */}
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => {
                          setDetailsId(log._id);
                          setDetailsOpen(true);
                        }}
                        className="break-all text-left font-mono text-sm text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                      >
                        {log.errorMessage}
                      </button>
                      <MetaLine
                        className="mt-1"
                        items={[
                          featureLabel(log.feature),
                          pagePath(log.pageUrl),
                          // Reports without a screen (a server or CSP report) store 0×0.
                          log.browserInfo.viewportWidth > 0 &&
                            `${log.browserInfo.viewportWidth}×${log.browserInfo.viewportHeight}`,
                          dateFormatter.format(new Date(log.timestamp)),
                        ]}
                      />
                    </div>
                    <div className="relative z-10 flex shrink-0 items-center gap-1 max-sm:[&>:first-child]:mr-auto sm:self-start">
                      <StatusSelect
                        value={status}
                        aria-label={t('statusAria', { date: dateFormatter.format(new Date(log.timestamp)) })}
                        onChange={(e) => handleStatusChange(log._id, e.target.value as ErrorStatus)}
                      >
                        {ERROR_STATUSES.map((option) => (
                          <option key={option} value={option}>
                            {statusLabel(option)}
                          </option>
                        ))}
                      </StatusSelect>
                      <RowOverflowMenu
                        label={tCommon('moreActions', { name: messageSnippet(log.errorMessage) })}
                        actions={[{ label: tCommon('delete'), destructive: true, onSelect: () => askDelete(log._id) }]}
                      />
                      <ChevronRight className="pointer-events-none size-4 text-muted-foreground" aria-hidden="true" />
                    </div>
                  </li>
                );
              })}
            </ul>
            {items.length > rows && (
              <Button variant="outline" onClick={() => setRows((count) => count + ROWS_STEP)}>
                {tCommon('showMore')}
              </Button>
            )}
          </>
        )}
      </AdminListWrapper>

      {details && (
        <DetailSheet
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          title={t('details')}
          className="sm:mx-auto sm:max-w-2xl"
        >
          <div className="space-y-5">
            <p className="break-all font-mono text-sm text-foreground">{details.errorMessage}</p>
            <DetailSection title={t('context')}>
              <DetailFacts
                items={[
                  [t('phase'), phaseLabel(details.phase)],
                  [t('browser'), details.browserInfo.userAgent],
                  [
                    t('viewport'),
                    details.browserInfo.viewportWidth > 0 &&
                      `${details.browserInfo.viewportWidth}×${details.browserInfo.viewportHeight}`,
                  ],
                  [t('platform'), details.browserInfo.platform],
                  [t('language'), details.browserInfo.language],
                  [
                    t('memory'),
                    details.browserInfo.deviceMemory && t('ram', { value: details.browserInfo.deviceMemory }),
                  ],
                  [
                    t('processor'),
                    details.browserInfo.hardwareConcurrency &&
                      t('cores', { count: details.browserInfo.hardwareConcurrency }),
                  ],
                  [t('connection'), details.browserInfo.connectionType],
                ]}
              />
            </DetailSection>

            {(details.cvFileType || details.cvFileSize !== undefined) && (
              <DetailSection title={t('cv')}>
                <DetailFacts
                  items={[
                    [t('cvFileType'), details.cvFileType],
                    [t('cvFileSize'), details.cvFileSize !== undefined && `${kb(details.cvFileSize)} KB`],
                    [
                      t('cvContentLength'),
                      details.cvContentLength !== undefined && t('characters', { count: details.cvContentLength }),
                    ],
                    [t('brutality'), details.brutalityLevel],
                  ]}
                />
              </DetailSection>
            )}

            {details.errorStack && (
              <DetailSection title={t('stackTrace')}>
                <pre className="whitespace-pre-wrap break-all font-mono text-2xs text-muted-foreground">
                  {details.errorStack}
                </pre>
              </DetailSection>
            )}
          </div>
        </DetailSheet>
      )}
    </div>
  );
}
