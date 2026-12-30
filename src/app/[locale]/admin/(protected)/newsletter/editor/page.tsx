'use client';

import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../../../../../convex/_generated/api';
import { EditionForm, type EditionFormData } from '@/components/admin/newsletter/edition-form';
import { NewsletterPreviewModal } from '@/components/admin/newsletter/newsletter-preview-modal';
import { AdminPageHeader } from '@/components/admin/admin-page-header';
import { ErrorAlert } from '@/components/shared/error-alert';

export default function NewsletterEditorPage() {
  const t = useTranslations('admin.newsletter.editor');
  const { push } = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewData, setPreviewData] = useState<EditionFormData | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const nextEditionNumber = useQuery(api.newsletterEditions.getNextEditionNumber);
  const createEdition = useMutation(api.newsletterEditions.create);
  const scheduleEdition = useMutation(api.newsletterEditions.schedule);
  const sendNow = useMutation(api.newsletterEditions.sendNow);

  async function handleSave(data: EditionFormData, action: 'draft' | 'schedule' | 'send'): Promise<void> {
    setIsSaving(true);
    setSaveError(null);

    try {
      const { id } = await createEdition({
        title: data.title,
        previewText: data.previewText,
        tipOfTheWeek: data.tipOfTheWeek,
        featuredResource: data.featuredResource,
        motivationalQuote: data.motivationalQuote,
        communityHighlight: data.communityHighlight,
        ctaSection: data.ctaSection,
        audience: data.audience,
      });

      if (action === 'schedule' && data.scheduledFor) {
        await scheduleEdition({ id, scheduledFor: data.scheduledFor });
      } else if (action === 'send') {
        await sendNow({ id });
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

  return (
    <>
      <AdminPageHeader
        title={nextEditionNumber === undefined ? t('newTitle') : t('newNumberedTitle', { number: nextEditionNumber })}
      />
      {saveError && <ErrorAlert message={saveError} className="mb-4" />}
      <EditionForm onSave={handleSave} onPreview={handlePreview} isSaving={isSaving} />

      {previewData && nextEditionNumber !== undefined && (
        <NewsletterPreviewModal
          isOpen={showPreview}
          onClose={() => setShowPreview(false)}
          edition={previewData}
          editionNumber={nextEditionNumber}
        />
      )}
    </>
  );
}
