'use client';

import { useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { Building2, ChevronRight, Trash2 } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getIntlLocale } from '@/lib/utils/locale';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { SegmentedControl } from '@/components/admin/segmented-control';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { AdminSectionHeader } from './admin-section-tabs';
import { AdminListSkeleton } from './admin-list-skeleton';
import { MetaLine } from './meta-line';
import { ErrorAlert } from '@/components/shared/error-alert';
import { EmptyState } from '@/components/shared/empty-state';
import { StatusSelect } from './status-pill';

type LeadStatus = 'new' | 'contacted' | 'closed';

const LEAD_STATUSES: LeadStatus[] = ['new', 'contacted', 'closed'];

type StatusFilter = 'all' | LeadStatus;
const STATUS_FILTERS: StatusFilter[] = ['all', ...LEAD_STATUSES];
const isStatusFilter = oneOf(STATUS_FILTERS);

type Lead = FunctionReturnType<typeof api.enterpriseLeads.list>[number];

/** Shown from `md` up; on a phone their values sit in the details. */
const DESKTOP_CELL = 'hidden md:table-cell';

/** Everything about one company that does not fit the row: contact, message and the delete. */
function EnterpriseLeadDetails({ lead, date, onDelete }: { lead: Lead; date: string; onDelete: () => void }) {
  const t = useTranslations('admin.enterprise');
  const rows = [
    { key: 'contact', label: t('columns.contact'), value: lead.contactName },
    {
      key: 'email',
      label: t('columns.email'),
      value: (
        <a href={`mailto:${lead.email}`} className="wrap-anywhere text-accent-link underline-offset-4 hover:underline">
          {lead.email}
        </a>
      ),
    },
    { key: 'teamSize', label: t('columns.teamSize'), value: lead.teamSize },
    { key: 'date', label: t('columns.date'), value: date },
  ];
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-3 text-sm">
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      {lead.message && (
        <section className="space-y-2">
          <h3 className="text-sm font-bold text-foreground">{t('columns.message')}</h3>
          <p className="whitespace-pre-wrap text-sm text-foreground">{lead.message}</p>
        </section>
      )}
      <div className="border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onDelete}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 aria-hidden="true" />
          {t('actions.delete', { company: lead.companyName })}
        </Button>
      </div>
    </div>
  );
}

export function AdminEnterpriseLeadsManager() {
  const t = useTranslations('admin.enterprise');
  const locale = useLocale();
  const leads = useQuery(api.enterpriseLeads.list);
  const updateStatus = useMutation(api.enterpriseLeads.updateStatus);
  const deleteLead = useMutation(api.enterpriseLeads.deleteLead);

  const [pendingDelete, setPendingDelete] = useState<Id<'enterpriseLeads'> | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const [filter, setFilter] = useQueryParam<StatusFilter>('status', 'all', isStatusFilter);
  const [detailsId, setDetailsId] = useState<Id<'enterpriseLeads'> | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const dateFormatter = useMemo(() => new Intl.DateTimeFormat(getIntlLocale(locale)), [locale]);

  async function handleStatusChange(id: Id<'enterpriseLeads'>, status: LeadStatus): Promise<void> {
    setUpdateFailed(false);
    await updateStatus({ id, status }).catch(() => setUpdateFailed(true));
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDelete) return;
    setDeleteFailed(false);
    try {
      await deleteLead({ id: pendingDelete });
    } catch (error) {
      setDeleteFailed(true);
      // Rethrown so the dialog stays open instead of closing as if the delete had worked.
      throw error;
    }
  }

  // Kept after closing so the sheet keeps its content while it slides out.
  const details = leads?.find((lead) => lead._id === detailsId);
  const visible = leads?.filter((lead) => filter === 'all' || lead.status === filter);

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
        description={t('confirmDelete.description')}
        onConfirm={handleConfirmDelete}
        keepOpenOnError
        error={deleteFailed ? t('errors.delete') : null}
      />
      <AdminSectionHeader section="leads" />

      {updateFailed && <ErrorAlert message={t('errors.update')} className="mb-4" />}

      {leads !== undefined && leads.length > 0 && (
        <SegmentedControl<StatusFilter>
          variant="chips"
          aria-label={t('filters.sheetTitle')}
          options={STATUS_FILTERS.map((id) => ({
            value: id,
            label: id === 'all' ? t('filters.all') : t(`status.${id}`),
          }))}
          value={filter}
          onChange={setFilter}
          className="mb-4"
        />
      )}

      {visible === undefined ? (
        <AdminListSkeleton label={t('loading')} rows={4} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={Building2}
          message={leads?.length ? t('emptyFiltered') : t('empty')}
          className="rounded-lg border border-border bg-card"
          action={
            leads?.length ? (
              <Button variant="outline" onClick={() => setFilter('all')}>
                {t('filters.showAll')}
              </Button>
            ) : (
              <Link href="/enterprise" className={buttonVariants({ variant: 'outline' })}>
                {t('emptyAction')}
              </Link>
            )
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.company')}</TableHead>
                <TableHead className={DESKTOP_CELL}>{t('columns.teamSize')}</TableHead>
                <TableHead className={DESKTOP_CELL}>{t('columns.date')}</TableHead>
                <TableHead>{t('columns.status')}</TableHead>
                <TableHead className="w-10" aria-label={t('aria.actions')} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((lead) => {
                const date = dateFormatter.format(new Date(lead.createdAt));
                const openDetails = () => {
                  setDetailsId(lead._id);
                  setDetailsOpen(true);
                };
                return (
                  <TableRow key={lead._id} onOpen={openDetails}>
                    <TableCell className="text-foreground">
                      {lead.companyName}
                      <MetaLine items={[lead.contactName, lead.email]} className="mt-0.5" />
                    </TableCell>
                    <TableCell className={`${DESKTOP_CELL} text-muted-foreground`}>{lead.teamSize}</TableCell>
                    <TableCell className={`${DESKTOP_CELL} whitespace-nowrap tabular-nums text-muted-foreground`}>
                      {date}
                    </TableCell>
                    <TableCell>
                      <StatusSelect
                        value={lead.status}
                        aria-label={t('aria.status', { company: lead.companyName })}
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
                        aria-label={t('actions.details', { company: lead.companyName })}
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
      )}

      {details && (
        <DetailSheet
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          title={details.companyName}
          className="sm:mx-auto sm:max-w-2xl"
        >
          <EnterpriseLeadDetails
            lead={details}
            date={dateFormatter.format(new Date(details.createdAt))}
            onDelete={() => {
              // One dialog at a time: the details give way to the confirmation.
              setDetailsOpen(false);
              setDeleteFailed(false);
              setPendingDelete(details._id);
            }}
          />
        </DetailSheet>
      )}
    </>
  );
}
