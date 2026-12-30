'use client';

import { useState, use } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../../../../../../convex/_generated/api';
import { EditionForm, type EditionFormData } from '@/components/admin/newsletter/edition-form';
import { NewsletterPreviewModal } from '@/components/admin/newsletter/newsletter-preview-modal';
import { PlainEditionPanel } from '@/components/admin/newsletter/plain-edition-panel';
import { EditionStats } from '@/components/admin/newsletter/edition-stats';
import { AdminPageHeader } from '@/components/admin/admin-page-header';
import { ErrorAlert } from '@/components/shared/error-alert';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Id } from '../../../../../../../../convex/_generated/dataModel';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function EditNewsletterEditionPage({ params }: PageProps) {
  const t = useTranslations('admin.newsletter.editor');
  const tStatus = useTranslations('admin.newsletter.status');
  const { id } = use(params);
  const { push } = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewData, setPreviewData] = useState<EditionFormData | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // One draft per click: the duplicate button stays disabled until the mutation settles.
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [duplicateFailed, setDuplicateFailed] = useState(false);

  const editionId = id as Id<'newsletterEditions'>;

  const edition = useQuery(api.newsletterEditions.getById, { id: editionId });
  const updateEdition = useMutation(api.newsletterEditions.update);
  const scheduleEdition = useMutation(api.newsletterEditions.schedule);
  const sendNow = useMutation(api.newsletterEditions.sendNow);
  const duplicateAsDraft = useMutation(api.newsletterEditions.duplicateAsDraft);

  async function handleSave(data: EditionFormData, action: 'draft' | 'schedule' | 'send'): Promise<void> {
    setIsSaving(true);
    setSaveError(null);

    try {
      await updateEdition({
        id: editionId,
        title: data.title,
        previewText: data.previewText,
        tipOfTheWeek: data.tipOfTheWeek,
        featuredResource: data.featuredResource,
        motivationalQuote: data.motivationalQuote,
        // null removes a section the admin closed; undefined would keep the saved one.
        communityHighlight: data.communityHighlight ?? null,
        ctaSection: data.ctaSection ?? null,
        // An empty list clears the segments back to everyone with consent; campaign
        // filters set through the MCP (split, received edition…) are kept.
        audience: { ...edition?.audience, segments: data.audience?.segments ?? [] },
      });

      if (action === 'schedule' && data.scheduledFor) {
        await scheduleEdition({ id: editionId, scheduledFor: data.scheduledFor });
      } else if (action === 'send') {
        await sendNow({ id: editionId });
      }

      push('/admin/newsletter');
    } catch (error) {
      console.error('Error saving edition:', error);
      setSaveError(t('saveError'));
    } finally {
      setIsSaving(false);
    }
  }

  function handlePreview(data: EditionFormData): void {
    setPreviewData(data);
    setShowPreview(true);
  }

  async function handleDuplicate(): Promise<void> {
    if (isDuplicating) return;
    setIsDuplicating(true);
    setDuplicateFailed(false);
    try {
      const result = await duplicateAsDraft({ id: editionId });
      push(`/admin/newsletter/editor/${result.id}`);
    } catch {
      setDuplicateFailed(true);
      setIsDuplicating(false);
    }
  }

  if (edition === undefined) {
    return (
      <>
        <AdminPageHeader title={t('editTitle')} />
        <div
          role="status"
          aria-label={t('loading')}
          className="h-96 animate-pulse rounded-lg border border-border bg-card motion-reduce:animate-none"
        />
      </>
    );
  }

  if (edition === null) {
    return (
      <>
        <AdminPageHeader title={t('editTitle')} />
        <div className="text-center py-12">
          <p className="text-muted-foreground">{t('notFound')}</p>
        </div>
      </>
    );
  }

  if (edition.kind === 'plain') {
    return (
      <>
        <AdminPageHeader title={edition.title} description={tStatus(edition.status)} />
        <PlainEditionPanel edition={edition} />
      </>
    );
  }

  // Template editions always carry these sections; the defaults only satisfy the optional schema type.
  const contentData: EditionFormData = {
    title: edition.title,
    previewText: edition.previewText,
    tipOfTheWeek: edition.tipOfTheWeek ?? { title: '', content: '' },
    featuredResource: edition.featuredResource ?? { title: '', description: '', url: '', type: 'guide' },
    motivationalQuote: edition.motivationalQuote ?? { quote: '', author: '' },
    communityHighlight: edition.communityHighlight,
    ctaSection: edition.ctaSection,
    audience: edition.audience,
  };

  if (edition.status === 'sent') {
    return (
      <>
        <AdminPageHeader
          title={t('sentTitle', { number: edition.editionNumber })}
          description={t('alreadySent')}
          actions={
            // A sent edition is read-only; duplicating it is the way to a new version.
            <Button onClick={handleDuplicate} disabled={isDuplicating}>
              <Copy className="size-4" />
              {t('duplicateAsDraft')}
            </Button>
          }
        />
        {duplicateFailed && <ErrorAlert message={t('duplicateError')} className="mb-4" />}
        <div className="mb-4">
          <EditionStats editionIds={[edition._id]} />
        </div>
        <EditionForm
          initialData={contentData}
          onSave={async () => {}}
          onPreview={handlePreview}
          isSaving={false}
          readOnly
        />
        {previewData && (
          <NewsletterPreviewModal
            isOpen={showPreview}
            onClose={() => setShowPreview(false)}
            edition={previewData}
            editionNumber={edition.editionNumber}
          />
        )}
      </>
    );
  }

  const initialData: EditionFormData = { ...contentData, scheduledFor: edition.scheduledFor };

  return (
    <>
      <AdminPageHeader
        title={t('editNumberedTitle', { number: edition.editionNumber })}
        description={edition.status === 'draft' ? undefined : tStatus(edition.status)}
      />
      {saveError && <ErrorAlert message={saveError} className="mb-4" />}
      <EditionForm initialData={initialData} onSave={handleSave} onPreview={handlePreview} isSaving={isSaving} />

      {previewData && (
        <NewsletterPreviewModal
          isOpen={showPreview}
          onClose={() => setShowPreview(false)}
          edition={previewData}
          editionNumber={edition.editionNumber}
        />
      )}
    </>
  );
}
