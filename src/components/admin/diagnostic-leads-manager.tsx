'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { ChevronRight, ClipboardCheck, Trash2 } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { EmptyState } from '@/components/shared/empty-state';
import { ErrorAlert } from '@/components/shared/error-alert';
import { FilterFields } from '@/components/shared/filter-fields';
import { getIntlLocale } from '@/lib/utils/locale';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import type { StatusColorKey } from '@/lib/constants/design-tokens';
import { DIAGNOSTIC_FORMS, SEGMENTS, type Classification, type Segment } from '@/lib/career-diagnostic/engine';
import { diagnosticSourceLabel } from '@/lib/career-diagnostic/origin';
import { SegmentedControl } from '@/components/admin/segmented-control';
import { AdminSectionHeader } from './admin-section-tabs';
import { AdminListSkeleton } from './admin-list-skeleton';
import { AdminSearchInput } from './admin-search-input';
import { DiagnosticFunnelPanel } from './diagnostic-funnel-panel';
import { StatusPill, StatusSelect } from './status-pill';
import { useDiagnosticSourceLabel } from './use-diagnostic-source-label';

type LeadStatus = 'new' | 'contacted' | 'won' | 'lost';

const LEAD_STATUSES: LeadStatus[] = ['new', 'contacted', 'won', 'lost'];
const CLASSIFICATIONS: Classification[] = ['hot', 'warm', 'cold'];
type ClassificationFilter = 'all' | Classification;
const CLASSIFICATION_FILTERS: ClassificationFilter[] = ['all', ...CLASSIFICATIONS];
type FormKind = 'short' | 'long';
const FORM_KINDS: FormKind[] = ['short', 'long'];
const isClassificationFilter = oneOf(CLASSIFICATION_FILTERS);
const isSegmentFilter = oneOf<Segment | ''>(['', ...SEGMENTS]);
const isFormFilter = oneOf<FormKind | ''>(['', ...FORM_KINDS]);
/** How long typing must pause before the search goes to the server. */
const SEARCH_DEBOUNCE_MS = 300;

/** A hot lead is the one to answer first; the rest read as plain text. */
const CLASSIFICATION_TONES: Record<Classification, StatusColorKey> = {
  hot: 'accent',
  warm: 'neutral',
  cold: 'neutral',
};

type LeadList = FunctionReturnType<typeof api.careerDiagnosticLeads.list>;
type Lead = LeadList['leads'][number];

/** Shown from `md` up; on a phone their values sit under the name. */
const DESKTOP_CELL = 'hidden md:table-cell';

const formKind = (lead: Lead) => DIAGNOSTIC_FORMS[lead.formVersion]?.kind ?? 'short';

/**
 * Free-text admin notes, saved when the field loses focus (or the sheet closes
 * with an unsaved edit). When the newest save fails it reports it and shows the
 * note that is actually saved, unless the admin typed since (that text stays and
 * the next blur retries); a failure overtaken by a newer save is ignored.
 */
function NotesField({
  id,
  name,
  initial,
  onError,
}: {
  id: Id<'careerDiagnosticLeads'>;
  name: string;
  initial: string;
  onError: () => void;
}) {
  const t = useTranslations('admin.diagnosticLeads');
  const update = useMutation(api.careerDiagnosticLeads.update);
  const [value, setValue] = useState(initial);
  // Read by the unmount save, so it tracks the field outside render. `saved` is
  // what the server holds or is about to hold (a blur resends only a different
  // note), `confirmed` the last note the server accepted; `request` numbers the
  // saves so only the newest one may roll the field back.
  const latest = useRef({
    value: initial,
    saved: initial,
    confirmed: initial,
    request: 0,
    confirmedRequest: 0,
    failedRequest: 0,
  });

  const save = useCallback(() => {
    const state = latest.current;
    const next = state.value;
    if (next === state.saved) return;
    const request = state.request + 1;
    state.request = request;
    state.saved = next;
    update({ id, adminNotes: next }).then(
      () => {
        if (request < state.confirmedRequest) return;
        state.confirmed = next;
        state.confirmedRequest = request;
        // The newest save failed, so the server now holds this older note.
        if (state.failedRequest === state.request) {
          const untouched = state.value === state.saved;
          state.saved = next;
          if (untouched) {
            state.value = next;
            setValue(next);
          }
        }
      },
      () => {
        // A newer save carries the whole note, so an older failure changes nothing.
        if (request !== state.request) return;
        state.failedRequest = request;
        state.saved = state.confirmed;
        if (state.value === next) {
          state.value = state.confirmed;
          setValue(state.confirmed);
        }
        onError();
      },
    );
  }, [id, onError, update]);

  // Closing the sheet with Escape can unmount the field before it blurs.
  useEffect(() => save, [save]);

  return (
    <Textarea
      size="sm"
      value={value}
      maxLength={2000}
      rows={3}
      placeholder={t('notesPlaceholder')}
      aria-label={t('aria.notes', { name })}
      onChange={(e) => {
        latest.current.value = e.target.value;
        setValue(e.target.value);
      }}
      onBlur={save}
    />
  );
}

/** Everything about one lead that does not fit the row: answers, origin, payment, consent, notes and erasure. */
function LeadDetails({
  lead,
  date,
  onNotesError,
  onDelete,
}: {
  lead: Lead;
  date: string;
  onNotesError: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('admin.diagnosticLeads');
  const sourceLabel = useDiagnosticSourceLabel();
  const rows: { key: string; label: string; value: React.ReactNode }[] = [
    { key: 'date', label: t('columns.date'), value: date },
    ...(lead.submissions > 1 ? [{ key: 'submissions', label: t('columns.submissions'), value: lead.submissions }] : []),
    { key: 'form', label: t('columns.form'), value: t(`forms.${formKind(lead)}`) },
    {
      key: 'segment',
      label: t('columns.segment'),
      value: `${t(`segments.${lead.segment}`)} (${lead.segment})`,
    },
    ...(lead.secondBrake
      ? [{ key: 'secondBrake', label: t('columns.secondBrake'), value: t(`secondBrakes.${lead.secondBrake}`) }]
      : []),
    {
      key: 'score',
      label: t('columns.score'),
      value: (
        <span className="flex flex-wrap items-center gap-2">
          {lead.score}/{lead.maxScore}
          <StatusPill tone={CLASSIFICATION_TONES[lead.classification]}>
            {t(`classification.${lead.classification}`)}
          </StatusPill>
        </span>
      ),
    },
    {
      key: 'origin',
      label: t('columns.origin'),
      value: (
        <>
          {/* The same source the funnel counts it under: UTM source, else referring site, else direct. */}
          <span className="block">{sourceLabel(diagnosticSourceLabel(lead.origin))}</span>
          {lead.origin.utm_campaign && <span className="block text-muted-foreground">{lead.origin.utm_campaign}</span>}
        </>
      ),
    },
    {
      key: 'paid',
      label: t('columns.paid'),
      value: t(lead.paid ? 'paid.yes' : 'paid.no'),
    },
    {
      key: 'marketing',
      label: t('columns.marketing'),
      value: t(lead.marketingOptIn ? 'marketing.yes' : 'marketing.no'),
    },
  ];

  return (
    <div className="space-y-6">
      <p className="-mt-3 wrap-anywhere text-sm text-muted-foreground">{lead.email}</p>
      <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-3 text-sm">
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      <section className="space-y-2">
        <h3 className="text-sm font-bold text-foreground">{t('columns.notes')}</h3>
        {lead.freeText && <p className="text-sm text-muted-foreground">{t('freeText', { text: lead.freeText })}</p>}
        <NotesField id={lead._id} name={lead.name} initial={lead.adminNotes ?? ''} onError={onNotesError} />
      </section>
      <div className="border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onDelete}
          className="h-auto whitespace-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 aria-hidden="true" />
          {t('actions.delete', { email: lead.email })}
        </Button>
      </div>
    </div>
  );
}

/**
 * Career diagnostic leads: latest submission per email, with temperature chips, one search and
 * exact segment, form and source filters (all combinable, applied on the server), the sales status, free-text notes, whether that email already pays and GDPR
 * erasure of every submission for an email.
 */
export function AdminDiagnosticLeadsManager() {
  const t = useTranslations('admin.diagnosticLeads');
  const locale = useLocale();
  const [classification, setClassification] = useQueryParam<ClassificationFilter>(
    'temperature',
    'all',
    isClassificationFilter,
  );
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useQueryParam<Segment | ''>('segment', '', isSegmentFilter);
  const [form, setForm] = useQueryParam<FormKind | ''>('form', '', isFormFilter);
  const [source, setSource] = useState('');

  // The server filters and counts over its whole window (more leads than it returns).
  const query = search.trim();
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const debouncedSource = useDebouncedValue(source.trim(), SEARCH_DEBOUNCE_MS);
  const result = useQuery(api.careerDiagnosticLeads.list, {
    search: debouncedQuery || undefined,
    classification: classification === 'all' ? undefined : classification,
    segment: segment || undefined,
    form: form || undefined,
    source: debouncedSource || undefined,
  });
  // A new filter loads with the last list still on screen instead of a spinner.
  const [shown, setShown] = useState(result && { ...result, matching: result.counts[classification] });
  useAdjustOnChange(() => {
    // The count belongs to the filter that asked for these rows, not to the one just picked.
    if (result !== undefined) setShown({ ...result, matching: result.counts[classification] });
  }, [result]);
  const leads = shown?.leads;
  // The server counts every match but returns the latest ones only.
  const matching = shown?.matching ?? 0;
  const update = useMutation(api.careerDiagnosticLeads.update);
  const deleteByEmail = useMutation(api.careerDiagnosticLeads.deleteByEmail);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [actionError, setActionError] = useState<'update' | 'notes' | null>(null);
  // Captured when the sheet opens, so a new filter result never blanks it.
  const [detailsLead, setDetailsLead] = useState<Lead | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const dateFormatter = useMemo(() => new Intl.DateTimeFormat(getIntlLocale(locale)), [locale]);
  const handleNotesError = useCallback(() => setActionError('notes'), []);

  // Kept after closing so the sheet keeps its content while it slides out. While the list
  // still has the lead its fresh copy replaces the captured one; otherwise the last copy stays.
  useAdjustOnChange(() => {
    const fresh = leads?.find((lead) => lead._id === detailsLead?._id);
    if (fresh) setDetailsLead(fresh);
  }, [leads]);
  const details = detailsLead;
  const activeCount = [segment, form, source.trim()].filter(Boolean).length;
  const hasFilters = classification !== 'all' || query !== '' || activeCount > 0;
  const visible = leads;

  function clearFields(): void {
    setSegment('');
    setForm('');
    setSource('');
  }

  function clearFilters(): void {
    setClassification('all');
    setSearch('');
    clearFields();
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDelete) return;
    setDeleteFailed(false);
    try {
      await deleteByEmail({ email: pendingDelete });
    } catch (error) {
      setDeleteFailed(true);
      // Rethrown so the dialog stays open instead of closing as if the erasure had worked.
      throw error;
    }
  }

  function handleStatusChange(id: Id<'careerDiagnosticLeads'>, status: LeadStatus): void {
    setActionError(null);
    update({ id, status }).catch(() => setActionError('update'));
  }

  return (
    <>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (open) return;
          setPendingDelete(null);
          setDeleteFailed(false);
        }}
        title={t('confirmDelete.title')}
        description={t('confirmDelete.description', { email: pendingDelete ?? '' })}
        onConfirm={handleConfirmDelete}
        keepOpenOnError
        error={deleteFailed ? t('errors.delete') : null}
      />
      <AdminSectionHeader section="leads" />

      <DiagnosticFunnelPanel />

      {actionError && <ErrorAlert message={t(`errors.${actionError}`)} className="mb-4" />}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl<ClassificationFilter>
          variant="chips"
          aria-label={t('filters.sheetTitle')}
          options={CLASSIFICATION_FILTERS.map((id) => ({
            value: id,
            label: id === 'all' ? t('filters.all') : t(`classification.${id}`),
          }))}
          value={classification}
          onChange={setClassification}
        />
        <AdminSearchInput
          value={search}
          onChange={setSearch}
          label={t('filters.search')}
          placeholder={t('filters.searchPlaceholder')}
          className="sm:w-72"
        />
      </div>

      <FilterFields
        sheetTitle={t('filters.sheetTitle')}
        activeCount={activeCount}
        resultCount={matching}
        onClear={clearFields}
        className="flex items-end gap-3"
      >
        <label className="flex-1 text-sm text-muted-foreground">
          {t('filters.segment')}
          <NativeSelect
            size="sm"
            variant="ghost"
            value={segment}
            onChange={(event) => setSegment(event.target.value as Segment | '')}
            className="mt-1"
          >
            <option value="">{t('filters.all')}</option>
            {SEGMENTS.map((key) => (
              <option key={key} value={key}>
                {`${t(`segments.${key}`)} (${key})`}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex-1 text-sm text-muted-foreground">
          {t('filters.form')}
          <NativeSelect
            size="sm"
            variant="ghost"
            value={form}
            onChange={(event) => setForm(event.target.value as FormKind | '')}
            className="mt-1"
          >
            <option value="">{t('filters.all')}</option>
            {FORM_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`forms.${kind}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex-1 text-sm text-muted-foreground">
          {t('filters.source')}
          <Input
            size="sm"
            variant="ghost"
            value={source}
            placeholder={t('filters.sourcePlaceholder')}
            onChange={(event) => setSource(event.target.value)}
            className="mt-1"
          />
        </label>
        {/* The phone row has its own clear action next to the sheet trigger. */}
        {activeCount > 0 && (
          <Button variant="ghost" onClick={clearFields} className="text-accent-link max-sm:hidden">
            {t('filters.clear')} <span className="font-bold tabular-nums">{activeCount}</span>
          </Button>
        )}
      </FilterFields>

      {visible === undefined ? (
        <AdminListSkeleton label={t('loading')} rows={4} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          message={hasFilters ? t('empty') : t('emptyAll')}
          className="rounded-lg border border-border bg-card"
          action={
            hasFilters ? (
              <Button variant="outline" onClick={clearFilters}>
                {t('clearFilters')}
              </Button>
            ) : (
              <Link href="/diagnostico" className={buttonVariants({ variant: 'outline' })}>
                {t('openDiagnostic')}
              </Link>
            )
          }
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.name')}</TableHead>
                  <TableHead className={DESKTOP_CELL}>{t('columns.segment')}</TableHead>
                  <TableHead>{t('columns.status')}</TableHead>
                  <TableHead className="w-10" aria-label={t('aria.actions')} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((lead) => {
                  const segmentLabel = `${t(`segments.${lead.segment}`)} (${lead.segment})`;
                  const classificationPill = (
                    <StatusPill tone={CLASSIFICATION_TONES[lead.classification]}>
                      {t(`classification.${lead.classification}`)}
                    </StatusPill>
                  );
                  const openDetails = () => {
                    setDetailsLead(lead);
                    setDetailsOpen(true);
                  };
                  return (
                    <TableRow key={lead._id} onOpen={openDetails}>
                      <TableCell className="text-foreground">
                        {lead.linkedinUrl ? (
                          <a
                            href={lead.linkedinUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent-link underline-offset-4 hover:underline"
                          >
                            {lead.name}
                          </a>
                        ) : (
                          lead.name
                        )}
                        <span className="mt-0.5 block wrap-anywhere text-xs text-muted-foreground">{lead.email}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground md:hidden">
                          {segmentLabel}
                          {classificationPill}
                        </span>
                      </TableCell>
                      <TableCell className={DESKTOP_CELL}>
                        <span className="flex flex-wrap items-center gap-2 text-foreground">
                          {segmentLabel}
                          {classificationPill}
                        </span>
                      </TableCell>
                      <TableCell>
                        <StatusSelect
                          value={lead.status}
                          aria-label={t('aria.status', { name: lead.name })}
                          onChange={(e) => handleStatusChange(lead._id, e.target.value as LeadStatus)}
                        >
                          {LEAD_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {t(`status.${status}`)}
                            </option>
                          ))}
                        </StatusSelect>
                      </TableCell>
                      <TableCell className="pl-0">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={openDetails}
                          aria-label={t('actions.details', { name: lead.name })}
                          aria-haspopup="dialog"
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <ChevronRight aria-hidden="true" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {leads && matching > leads.length && (
            <p className="mt-2 text-sm text-muted-foreground">
              {t('truncated', { shown: leads.length, total: matching })}
            </p>
          )}
        </>
      )}

      {details && (
        <DetailSheet
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          title={details.name}
          className="sm:mx-auto sm:max-w-2xl"
        >
          <LeadDetails
            lead={details}
            date={dateFormatter.format(new Date(details.createdAt))}
            onNotesError={handleNotesError}
            onDelete={() => {
              // One dialog at a time: the details give way to the confirmation.
              setDetailsOpen(false);
              setDeleteFailed(false);
              setPendingDelete(details.email);
            }}
          />
        </DetailSheet>
      )}
    </>
  );
}
