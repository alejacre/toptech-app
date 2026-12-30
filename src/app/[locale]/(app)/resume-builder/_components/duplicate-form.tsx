'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { FormField } from '@/components/shared/form-field';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { RESUME_DOCUMENT_LIMITS } from '../../../../../../convex/lib/resumeDocumentValidators';

interface DuplicateFormProps {
  documentId: Id<'resumeDocuments'>;
  currentTitle: string;
  /** Preselects a job (e.g. arriving from the job tracker). */
  defaultJobId?: Id<'jobApplications'> | null;
  onCancel: () => void;
}

/** Free copy of a document, optionally bound to a job application. Navigates to the copy. */
export function DuplicateForm({ documentId, currentTitle, defaultJobId, onCancel }: DuplicateFormProps) {
  const t = useTranslations('tools.resumeBuilder.variants');
  const tErrors = useTranslations('tools.resumeBuilder.errors');
  const tEditor = useTranslations('tools.resumeBuilder.editor');
  const router = useRouter();
  const reportError = useErrorReporter();
  const jobs = useQuery(api.jobApplications.getMyJobSummaries);
  const duplicate = useMutation(api.resumeDocuments.duplicate);
  const [jobId, setJobId] = useState<string>(defaultJobId ?? '');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedJob = jobs?.find((job) => job._id === jobId);
  const placeholder = selectedJob ? `${currentTitle} (${selectedJob.company})` : `${currentTitle} (2)`;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const id = await duplicate({
        id: documentId,
        title: title.trim() || placeholder,
        jobApplicationId: jobId ? (jobId as Id<'jobApplications'>) : undefined,
      });
      router.push(`/resume-builder/${id}`);
    } catch (err) {
      setBusy(false);
      setError(tErrors('createFailed'));
      reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_duplicate' });
    }
  };

  return (
    <form
      onSubmit={submit}
      aria-labelledby="duplicate-title"
      className="space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <div>
        <h2 id="duplicate-title" className="font-display text-base font-bold text-foreground">
          {t('duplicateTitle')}
        </h2>
        <p className="text-xs text-muted-foreground">{t('duplicateHint')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t('forJob')} htmlFor="duplicate-job">
          <NativeSelect id="duplicate-job" value={jobId} onChange={(event) => setJobId(event.target.value)}>
            <option value="">{t('noJob')}</option>
            {jobs?.map((job) => (
              <option key={job._id} value={job._id}>
                {job.role}, {job.company}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label={t('titleLabel')} htmlFor="duplicate-name">
          <Input
            id="duplicate-name"
            variant="ghost"
            value={title}
            maxLength={RESUME_DOCUMENT_LIMITS.title}
            placeholder={placeholder}
            onChange={(event) => setTitle(event.target.value)}
            className="py-2 text-sm"
          />
        </FormField>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {tEditor('cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? t('creating') : t('create')}
        </Button>
      </div>
    </form>
  );
}
