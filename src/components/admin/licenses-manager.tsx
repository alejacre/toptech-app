'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { Check, Copy, LoaderCircle, Plus } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { TIMED_LICENSE_DURATION_MS, TIMED_LICENSE_MAX_SEATS } from '../../../convex/lib/timedLicenses';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorAlert } from '@/components/shared/error-alert';
import { getPathname } from '@/i18n/navigation';
import { formatLicenseDate, formatLicenseTime, madridLocalToUtc } from '@/lib/timed-licenses/format';
import { AdminSectionHeader } from './admin-section-tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { AdminPanel, AdminPanelSkeleton } from './admin-panel';
import { MetaLine } from './meta-line';
import { RowOverflowMenu } from './row-overflow-menu';
import { StatusPill } from './status-pill';

type LicenseState = 'upcoming' | 'active' | 'ended' | 'revoked';

const STATE_TONE = { upcoming: 'neutral', active: 'success', ended: 'neutral', revoked: 'neutral' } as const;

/**
 * Timed licences ("licencias de 2 h"): one link per talk; whoever activates it
 * gets the talk pass for two hours from the start. The server owns the window
 * and the seat count; this page only creates, lists and cancels.
 */
export function AdminLicensesManager() {
  const t = useTranslations('admin.licenses');
  const locale = useLocale();
  const licenses = useQuery(api.timedLicenses.list);
  const create = useMutation(api.timedLicenses.create);
  const revoke = useMutation(api.timedLicenses.revoke);
  const [name, setName] = useState('');
  const [startsAtLocal, setStartsAtLocal] = useState('');
  const [seats, setSeats] = useState('50');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<Id<'timedLicenses'> | null>(null);
  const [busy, setBusy] = useState<Id<'timedLicenses'> | null>(null);

  const startsAt = madridLocalToUtc(startsAtLocal);
  const endsLabel = startsAt === null ? null : formatLicenseTime(startsAt + TIMED_LICENSE_DURATION_MS, locale);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (startsAt === null) return;
    setSubmitting(true);
    setError(null);
    try {
      await create({ name, startsAt, seats: Number(seats) });
      setName('');
      setStartsAtLocal('');
    } catch (cause) {
      console.error(cause);
      setError(t('createError'));
    } finally {
      setSubmitting(false);
    }
  }

  function linkFor(code: string): string {
    return `${window.location.origin}${getPathname({ href: `/l/${code}`, locale })}`;
  }

  async function copyLink(code: string) {
    try {
      await navigator.clipboard.writeText(linkFor(code));
      setCopied(code);
      setTimeout(() => setCopied((current) => (current === code ? null : current)), 2000);
    } catch (cause) {
      console.error(cause);
    }
  }

  async function handleRevoke(licenseId: Id<'timedLicenses'>) {
    setBusy(licenseId);
    try {
      await revoke({ licenseId });
    } catch (cause) {
      console.error(cause);
    } finally {
      setBusy(null);
    }
  }

  const createPanel = (
    <AdminPanel key="create" title={t('createTitle')} info={t('description')}>
      <form
        onSubmit={handleSubmit}
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] lg:grid-cols-[minmax(0,1fr)_auto_auto_auto] lg:items-end"
      >
        <label className="grid gap-1.5 text-sm font-normal text-foreground sm:col-span-3 lg:col-span-1">
          {t('name')}
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={2}
            maxLength={120}
            placeholder={t('namePlaceholder')}
            size="sm"
            required
          />
        </label>
        <label className="grid gap-1.5 text-sm font-normal text-foreground">
          {t('startsAt')}
          <Input
            type="datetime-local"
            value={startsAtLocal}
            onChange={(event) => setStartsAtLocal(event.target.value)}
            size="sm"
            required
          />
        </label>
        <label className="grid gap-1.5 text-sm font-normal text-foreground">
          {t('seats')}
          <Input
            type="number"
            min={1}
            max={TIMED_LICENSE_MAX_SEATS}
            step={1}
            value={seats}
            onChange={(event) => setSeats(event.target.value)}
            size="sm"
            className="sm:w-24"
            required
          />
        </label>
        <Button type="submit" disabled={submitting || startsAt === null} className="self-end">
          {submitting ? <LoaderCircle className="animate-spin" /> : <Plus />}
          {submitting ? t('creating') : t('create')}
        </Button>
      </form>
      {endsLabel !== null && (
        <p className="mt-2 text-xs tabular-nums text-muted-foreground" data-testid="license-ends">
          {t('endsAt', { time: endsLabel })}
        </p>
      )}
      {error && <ErrorAlert message={error} className="mt-3 py-2.5" />}
    </AdminPanel>
  );

  const listPanel = (
    <AdminPanel key="list" title={t('listTitle')} padded={false}>
      {licenses === undefined ? (
        <AdminPanelSkeleton label={t('loading')} />
      ) : licenses.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {licenses.map((license) => {
            const state = license.state as LicenseState;
            const live = state === 'upcoming' || state === 'active';
            return (
              <li key={license._id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-bold text-foreground">{license.name}</span>
                    <StatusPill tone={STATE_TONE[state]}>{t(`status.${state}`)}</StatusPill>
                  </p>
                  <MetaLine
                    className="mt-0.5 tabular-nums"
                    items={[
                      formatLicenseDate(license.startsAt, locale),
                      t('window', {
                        start: formatLicenseTime(license.startsAt, locale),
                        end: formatLicenseTime(license.endsAt, locale),
                      }),
                      t('redeemed', { redeemed: license.redeemed, seats: license.seats }),
                      <span key="path" className="font-mono">{`/l/${license.code}`}</span>,
                    ]}
                  />
                </div>
                {live && (
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => void copyLink(license.code)}>
                      {copied === license.code ? <Check /> : <Copy />}
                      {copied === license.code ? t('copied') : t('copy')}
                    </Button>
                    <RowOverflowMenu
                      label={t('more', { name: license.name })}
                      disabled={busy === license._id}
                      actions={[
                        { label: t('revoke'), destructive: true, onSelect: () => setPendingRevoke(license._id) },
                      ]}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </AdminPanel>
  );

  // The list leads and the form drops below it, unless there is nothing to list yet.
  const listFirst = licenses === undefined || licenses.length > 0;

  return (
    <>
      <AdminSectionHeader section="users" />
      <ConfirmDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => !open && setPendingRevoke(null)}
        title={t('revokeTitle')}
        description={t('revokeConfirm')}
        confirmLabel={t('revoke')}
        onConfirm={async () => {
          if (pendingRevoke) await handleRevoke(pendingRevoke);
        }}
      />
      <div className="space-y-6">
        {listFirst ? listPanel : createPanel}
        {listFirst ? createPanel : listPanel}
      </div>
    </>
  );
}
