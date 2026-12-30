'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { getIntlLocale } from '@/lib/utils/locale';

/**
 * Results of the retired one-shot builder, offered as seeds for "Mi CV". No AI
 * and no quota: the import is a pure mapping the user then reviews.
 */
export function LegacyImportList() {
  const t = useTranslations('tools.resumeBuilder.import');
  const tErrors = useTranslations('tools.resumeBuilder.errors');
  const locale = useLocale();
  const router = useRouter();
  const reportError = useErrorReporter();
  const legacy = useQuery(api.generatedResumes.getMyRecent);
  const importResume = useMutation(api.resumeDocuments.importFromGeneratedResume);
  const [busyId, setBusyId] = useState<Id<'generatedResumes'> | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!legacy || legacy.length === 0) return null;
  const dateFormat = new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' });

  const handleImport = async (id: Id<'generatedResumes'>) => {
    setBusyId(id);
    setError(null);
    try {
      const documentId = await importResume({ generatedResumeId: id });
      router.push(`/resume-builder/${documentId}`);
    } catch (err) {
      setBusyId(null);
      setError(tErrors('createFailed'));
      reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_import' });
    }
  };

  return (
    <section aria-labelledby="legacy-import-title" className="space-y-3">
      <div>
        <h2 id="legacy-import-title" className="font-display text-lg font-bold text-foreground">
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <ul className="space-y-2">
        {legacy.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
          >
            <span className="flex flex-wrap gap-x-3 text-sm">
              {item.targetRole && <span className="text-foreground">{item.targetRole}</span>}
              <span className="text-muted-foreground">{dateFormat.format(item.createdAt)}</span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyId !== null}
              onClick={() => void handleImport(item.id)}
            >
              {busyId === item.id ? t('importing') : t('cta')}
            </Button>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
