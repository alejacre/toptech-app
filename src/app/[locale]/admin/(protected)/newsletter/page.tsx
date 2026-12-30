'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../../../../convex/_generated/api';
import { Plus, Users } from 'lucide-react';
import { Link, useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { AdminSectionHeader } from '@/components/admin/admin-section-tabs';
import { AdminNotice } from '@/components/admin/admin-notice';
import { NewsletterDetail } from '@/components/admin/details/newsletter-detail';
import { EditionList } from '@/components/admin/newsletter/edition-list';

export default function AdminNewsletterPage() {
  const t = useTranslations('admin.newsletter.list');
  const { push } = useRouter();
  const [showSubscribers, setShowSubscribers] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Id<'newsletterEditions'> | null>(null);
  const [pendingSendTest, setPendingSendTest] = useState<Id<'newsletterEditions'> | null>(null);
  const [testSentSuccess, setTestSentSuccess] = useState(false);

  const editions = useQuery(api.newsletterEditions.list, {});
  const deleteEdition = useMutation(api.newsletterEditions.deleteEdition);
  const duplicateAsDraft = useMutation(api.newsletterEditions.duplicateAsDraft);
  const sendToAdmins = useMutation(api.newsletterEditions.sendToAdmins);

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDelete) return;
    await deleteEdition({ id: pendingDelete });
  }

  async function handleDuplicate(id: Id<'newsletterEditions'>): Promise<void> {
    const result = await duplicateAsDraft({ id });
    push(`/admin/newsletter/editor/${result.id}`);
  }

  async function handleConfirmSendTest(): Promise<void> {
    if (!pendingSendTest) return;
    await sendToAdmins({ id: pendingSendTest });
    setTestSentSuccess(true);
    setTimeout(() => setTestSentSuccess(false), 3000);
  }

  return (
    <>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t('deleteDialog.title')}
        description={t('deleteDialog.description')}
        onConfirm={handleConfirmDelete}
      />
      <ConfirmDialog
        open={pendingSendTest !== null}
        onOpenChange={(open) => !open && setPendingSendTest(null)}
        title={t('sendTestDialog.title')}
        description={t('sendTestDialog.description')}
        confirmLabel={t('sendTestDialog.confirm')}
        variant="default"
        onConfirm={handleConfirmSendTest}
      />
      <DetailSheet
        open={showSubscribers}
        onOpenChange={setShowSubscribers}
        title={t('subscribers')}
        className="mx-auto max-w-2xl"
      >
        <NewsletterDetail />
      </DetailSheet>
      <AdminSectionHeader
        section="content"
        actions={
          <>
            <Button variant="outline" onClick={() => setShowSubscribers(true)}>
              <Users className="size-4" />
              {t('viewSubscribers')}
            </Button>
            {/* With no editions the empty state carries the only "create" action. */}
            {editions !== undefined && editions.length > 0 && (
              <Button asChild>
                <Link href="/admin/newsletter/editor">
                  <Plus className="size-4" />
                  {t('newEdition')}
                </Link>
              </Button>
            )}
          </>
        }
      />

      {testSentSuccess && (
        <AdminNotice type="success" role="status" className="mb-4">
          {t('testSent')}
        </AdminNotice>
      )}

      <EditionList
        editions={editions}
        onDelete={setPendingDelete}
        onDuplicate={handleDuplicate}
        onSendToAdmins={setPendingSendTest}
      />
    </>
  );
}
