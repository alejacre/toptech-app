'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useConvex, useMutation, useQuery } from 'convex/react';
import { Download, Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  normalizeOrganizationProgressScopes,
  ORGANIZATION_PROGRESS_SCOPES,
  organizationProgressScopesEqual,
  type OrganizationProgressScope,
} from '@/lib/constants/organization-progress';
import { ProfileCardHeader } from './profile-card-header';
import { saveBlob } from '@/lib/utils/save-blob';

export type OrganizationPrivacyRow = (typeof api.organizationProgress.listMine._returnType)[number];

type PrivacyExportPage<T> = {
  page: T[];
  isDone: boolean;
  continueCursor: string;
};

type OrganizationPrivacyControlsViewProps = {
  rows: OrganizationPrivacyRow[] | undefined;
  grantsEnabled: boolean;
  exportState: 'idle' | 'exporting' | 'error';
  onGrant: (organizationId: Id<'organizations'>, scopes: OrganizationProgressScope[]) => Promise<unknown>;
  onRevoke: (organizationId: Id<'organizations'>) => Promise<unknown>;
  onRevokeAll: () => Promise<unknown>;
  onExport: () => Promise<void>;
};

type PendingAction = { type: 'grant' | 'revoke'; organizationId: Id<'organizations'> } | { type: 'revokeAll' } | null;

export async function collectPrivacyExportPages<T>(
  loadPage: (cursor: string | null) => Promise<PrivacyExportPage<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;

  for (;;) {
    const page = await loadPage(cursor);
    rows.push(...page.page);
    if (page.isDone) return rows;
    cursor = page.continueCursor;
  }
}

function OrganizationConsentRow({
  row,
  grantsEnabled,
  disabled,
  pendingAction,
  hasError,
  onGrant,
  onRevoke,
}: {
  row: OrganizationPrivacyRow;
  grantsEnabled: boolean;
  disabled: boolean;
  pendingAction: PendingAction;
  hasError: boolean;
  onGrant: (organizationId: Id<'organizations'>, scopes: OrganizationProgressScope[]) => Promise<boolean>;
  onRevoke: (organizationId: Id<'organizations'>) => Promise<boolean>;
}) {
  const t = useTranslations('pages.profile.organizationPrivacy');
  const locale = useLocale();
  const headingId = `organization-progress-${row.organization.id}-heading`;
  const activeScopes = row.consent?.status === 'granted' ? normalizeOrganizationProgressScopes(row.consent.scopes) : [];
  const [selectedScopes, setSelectedScopes] = useState<OrganizationProgressScope[]>(activeScopes);
  const activeScopesKey = activeScopes.join(',');

  useAdjustOnChange(() => {
    setSelectedScopes(activeScopesKey.length > 0 ? (activeScopesKey.split(',') as OrganizationProgressScope[]) : []);
  }, [activeScopesKey]);

  const isGranted = row.consent?.status === 'granted';
  const isGranting = pendingAction?.type === 'grant' && pendingAction.organizationId === row.organization.id;
  const isRevoking = pendingAction?.type === 'revoke' && pendingAction.organizationId === row.organization.id;
  const hasChanges = !organizationProgressScopesEqual(selectedScopes, activeScopes);
  const canSave = grantsEnabled && row.canGrant && selectedScopes.length > 0 && (!isGranted || hasChanges);

  const toggleScope = (scope: OrganizationProgressScope, checked: boolean) => {
    setSelectedScopes((current) =>
      normalizeOrganizationProgressScopes(
        checked ? [...current, scope] : current.filter((candidate) => candidate !== scope),
      ),
    );
  };

  const save = () => onGrant(row.organization.id, selectedScopes);
  const revoke = async () => {
    if (await onRevoke(row.organization.id)) {
      setSelectedScopes([]);
    }
  };

  let consentStatus = t('status.notGranted');
  if (row.requiresReconsent) consentStatus = t('status.reconsent');
  else if (isGranted) consentStatus = t('status.granted');
  else if (row.consent?.status === 'revoked') consentStatus = t('status.revoked');

  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="border-t border-border py-5 first:border-t-0 first:pt-0 last:pb-0"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id={headingId} className="font-display font-bold text-foreground">
            {row.organization.name}
          </h3>
          <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
            <span>{consentStatus}</span>
            <span>{t('version', { version: row.currentPolicyVersion })}</span>
          </p>
        </div>
        {isGranted && row.consent && (
          <p className="text-xs text-muted-foreground sm:text-right">
            {t('grantedAt', {
              date: new Date(row.consent.grantedAt).toLocaleDateString(locale),
            })}
          </p>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {ORGANIZATION_PROGRESS_SCOPES.map((scope) => {
          const id = `organization-progress-${row.organization.id}-${scope}`;
          const checked = selectedScopes.includes(scope);
          return (
            <div key={scope} className="flex items-start gap-3">
              <Checkbox
                id={id}
                checked={checked}
                disabled={!grantsEnabled || !row.canGrant || disabled}
                onCheckedChange={(next) => toggleScope(scope, next)}
                className="mt-0.5"
              />
              <label htmlFor={id} className="min-w-0 cursor-pointer">
                <span className="block text-sm font-normal text-foreground">{t(`scopes.${scope}.title`)}</span>
                <span className="block text-xs leading-relaxed text-muted-foreground">
                  {t(`scopes.${scope}.description`)}
                </span>
              </label>
            </div>
          );
        })}
      </div>

      {!row.canGrant && <p className="mt-4 text-xs text-muted-foreground">{t('notEligible')}</p>}
      {hasError && (
        <p role="alert" className="mt-4 text-xs text-destructive">
          {t('errors.save')}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canSave || disabled}
          aria-busy={isGranting}
          onClick={save}
        >
          {isGranting ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
          {isGranted ? t('actions.save') : t('actions.grant')}
        </Button>
        {row.hasRevocableConsent && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} aria-busy={isRevoking} onClick={revoke}>
            {isRevoking ? <Loader2 className="size-4 animate-spin" /> : <ShieldOff className="size-4" />}
            {t('actions.revoke')}
          </Button>
        )}
      </div>
    </div>
  );
}

export function OrganizationPrivacyControlsView({
  rows,
  grantsEnabled,
  exportState,
  onGrant,
  onRevoke,
  onRevokeAll,
  onExport,
}: OrganizationPrivacyControlsViewProps) {
  const t = useTranslations('pages.profile.organizationPrivacy');
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [failedAction, setFailedAction] = useState<PendingAction>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const hasRevocableConsent = rows?.some((row) => row.hasRevocableConsent) ?? false;
  const isBusy = pendingAction !== null || exportState === 'exporting';

  const runAction = async (action: Exclude<PendingAction, null>, callback: () => Promise<unknown>, success: string) => {
    setPendingAction(action);
    setFailedAction(null);
    setSuccessMessage(null);
    try {
      await callback();
      setSuccessMessage(success);
      return true;
    } catch {
      setFailedAction(action);
      return false;
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <div className="mb-6 bg-card border border-border rounded-lg p-6 md:p-8">
      <ProfileCardHeader title={t('title')} subtitle={t('subtitle')} />

      <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{t('purpose')}</p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t('recipients')}</p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t('auditDisclosure')}</p>
      {!grantsEnabled && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t('grantingDisabled')}</p>}

      <div className="mt-5">
        {rows === undefined ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('loading')}
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-foreground">{t('empty')}</p>
        ) : (
          rows.map((row) => (
            <OrganizationConsentRow
              key={row.organization.id}
              row={row}
              grantsEnabled={grantsEnabled}
              disabled={isBusy}
              pendingAction={pendingAction}
              hasError={failedAction?.type !== 'revokeAll' && failedAction?.organizationId === row.organization.id}
              onGrant={(organizationId, scopes) =>
                runAction({ type: 'grant', organizationId }, () => onGrant(organizationId, scopes), t('success.saved'))
              }
              onRevoke={(organizationId) =>
                runAction({ type: 'revoke', organizationId }, () => onRevoke(organizationId), t('success.revoked'))
              }
            />
          ))
        )}
      </div>

      {failedAction?.type === 'revokeAll' && (
        <p role="alert" className="mt-4 text-xs text-destructive">
          {t('errors.revokeAll')}
        </p>
      )}
      {exportState === 'error' && (
        <p role="alert" className="mt-4 text-xs text-destructive">
          {t('errors.export')}
        </p>
      )}
      {successMessage && (
        <p role="status" aria-live="polite" className="mt-4 text-xs text-muted-foreground">
          {successMessage}
        </p>
      )}

      <div className="mt-6 border-t border-border pt-5 flex flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" className="gap-2" disabled={isBusy} onClick={onExport}>
          {exportState === 'exporting' ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {exportState === 'exporting' ? t('actions.exporting') : t('actions.export')}
        </Button>
        {hasRevocableConsent && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="outline" className="gap-2" disabled={isBusy}>
                {pendingAction?.type === 'revokeAll' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ShieldOff className="size-4" />
                )}
                {t('actions.revokeAll')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('revokeAllDialog.title')}</AlertDialogTitle>
                <AlertDialogDescription>{t('revokeAllDialog.description')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('revokeAllDialog.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => void runAction({ type: 'revokeAll' }, onRevokeAll, t('success.revokedAll'))}
                >
                  {t('revokeAllDialog.confirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
    </div>
  );
}

function downloadPrivacyExport(data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  saveBlob(blob, `toptech-organization-privacy-${new Date().toISOString().slice(0, 10)}.json`);
}

export function OrganizationPrivacyControls({ enabled, grantsEnabled }: { enabled: boolean; grantsEnabled: boolean }) {
  const rows = useQuery(api.organizationProgress.listMine, enabled ? {} : 'skip');
  const grant = useMutation(api.organizationProgress.grant);
  const revoke = useMutation(api.organizationProgress.revoke);
  const revokeAll = useMutation(api.organizationProgress.revokeAll);
  const convex = useConvex();
  const [exportState, setExportState] = useState<'idle' | 'exporting' | 'error'>('idle');

  const handleExport = async () => {
    setExportState('exporting');
    try {
      const metadata = await convex.query(api.organizationProgress.getMyPrivacyExportMetadata, {});
      const consents = await collectPrivacyExportPages((cursor) =>
        convex.query(api.organizationProgress.listMyConsentsPage, {
          paginationOpts: { cursor, numItems: 100 },
        }),
      );
      const consentEvents = await collectPrivacyExportPages((cursor) =>
        convex.query(api.organizationProgress.listMyConsentEventsPage, {
          paginationOpts: { cursor, numItems: 100 },
        }),
      );
      const readAudit = await collectPrivacyExportPages((cursor) =>
        convex.query(api.organizationProgress.listMyReadAuditPage, {
          paginationOpts: { cursor, numItems: 100 },
        }),
      );

      downloadPrivacyExport({
        ...metadata,
        consents,
        consentEvents,
        institutionalReadAudit: readAudit,
      });
      setExportState('idle');
    } catch {
      setExportState('error');
    }
  };

  return (
    <OrganizationPrivacyControlsView
      rows={rows}
      grantsEnabled={grantsEnabled}
      exportState={exportState}
      onGrant={(organizationId, scopes) => grant({ organizationId, scopes })}
      onRevoke={(organizationId) => revoke({ organizationId })}
      onRevokeAll={() => revokeAll({})}
      onExport={handleExport}
    />
  );
}
