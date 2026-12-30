'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useAuthActions } from '@convex-dev/auth/react';
import { m } from 'framer-motion';
import { Download, Loader2, Trash2 } from 'lucide-react';
import { useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { fadeInUp } from '@/lib/constants/animations';
import { saveBlob } from '@/lib/utils/save-blob';
import { ACCOUNT_DELETE_ERRORS, confirmationMatches } from '../../../../../../convex/lib/accountDeletion';
import { ProfileCardHeader } from './profile-card-header';

type DeleteResult = { ok: true } | { ok: false; code?: string; organizations?: string[] };

type ViewProps = {
  email: string | undefined;
  onExport: () => Promise<void>;
  onDelete: (confirmation: string) => Promise<DeleteResult>;
};

function deleteErrorKey(code: string | undefined) {
  switch (code) {
    case ACCOUNT_DELETE_ERRORS.organizationOwner:
      return 'delete.errors.owner' as const;
    case ACCOUNT_DELETE_ERRORS.confirmationMismatch:
      return 'delete.errors.mismatch' as const;
    case ACCOUNT_DELETE_ERRORS.billingUnavailable:
      return 'delete.errors.billing' as const;
    default:
      return 'delete.errors.generic' as const;
  }
}

export function AccountDataControlsView({ email, onExport, onDelete }: ViewProps): React.ReactElement {
  const t = useTranslations('pages.profile.accountData');
  const [exportState, setExportState] = useState<'idle' | 'exporting' | 'error'>('idle');
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleExport = async () => {
    setExportState('exporting');
    try {
      await onExport();
      setExportState('idle');
    } catch {
      setExportState('error');
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    const result = await onDelete(confirmation).catch((): DeleteResult => ({ ok: false }));
    if (!result.ok) {
      setDeleteError(t(deleteErrorKey(result.code), { organizations: result.organizations?.join(', ') ?? '' }));
      setDeleting(false);
    }
  };

  const canConfirm = confirmationMatches(confirmation, email) && !deleting;

  return (
    <m.div
      {...fadeInUp}
      transition={{ ...fadeInUp.transition, delay: 0.11 }}
      className="bg-card border border-border rounded-lg p-6 md:p-8"
    >
      <ProfileCardHeader title={t('title')} className="mb-5" />

      <div className="space-y-5">
        <div>
          <p className="text-sm text-muted-foreground mb-3">{t('export.description')}</p>
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            disabled={exportState === 'exporting'}
            onClick={() => void handleExport()}
          >
            {exportState === 'exporting' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {exportState === 'exporting' ? t('export.exporting') : t('export.button')}
          </Button>
          {exportState === 'error' && <p className="mt-2 text-sm text-destructive">{t('export.error')}</p>}
        </div>

        <div className="border-t border-border pt-5">
          <p className="text-sm text-muted-foreground mb-3">{t('delete.description')}</p>
          <AlertDialog
            onOpenChange={(open) => {
              if (!open && !deleting) {
                setConfirmation('');
                setDeleteError(null);
              }
            }}
          >
            <AlertDialogTrigger asChild>
              <Button type="button" variant="destructive" className="gap-2">
                <Trash2 className="size-4" />
                {t('delete.button')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('delete.dialogTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('delete.dialogDescription')}</AlertDialogDescription>
              </AlertDialogHeader>
              <div>
                <label htmlFor="account-delete-confirmation" className="block text-sm font-normal mb-2">
                  {t('delete.confirmLabel')}
                </label>
                <Input
                  id="account-delete-confirmation"
                  variant="ghost"
                  autoComplete="off"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
                {deleteError && (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    {deleteError}
                  </p>
                )}
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>{t('delete.cancel')}</AlertDialogCancel>
                <Button
                  type="button"
                  variant="destructive"
                  className="gap-2"
                  disabled={!canConfirm}
                  onClick={() => void handleDelete()}
                >
                  {deleting && <Loader2 className="size-4 animate-spin" />}
                  {deleting ? t('delete.deleting') : t('delete.confirm')}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </m.div>
  );
}

async function downloadExport(): Promise<void> {
  const response = await fetch('/api/account/export', { method: 'POST' });
  if (!response.ok) throw new Error('export failed');
  saveBlob(await response.blob(), `toptech-data-${new Date().toISOString().slice(0, 10)}.zip`);
}

/** Profile card: GDPR export and self-service account deletion. */
export function AccountDataControls({ email }: { email: string | undefined }): React.ReactElement {
  const { signOut } = useAuthActions();
  const router = useRouter();

  const deleteAccount = async (confirmation: string): Promise<DeleteResult> => {
    const response = await fetch('/api/account/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation }),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { code?: string; organizations?: string[] };
      return { ok: false, code: data.code, organizations: data.organizations };
    }
    await signOut().catch(() => undefined);
    router.replace('/');
    return { ok: true };
  };

  return <AccountDataControlsView email={email} onExport={downloadExport} onDelete={deleteAccount} />;
}
