'use client';

import { useState } from 'react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormField } from '@/components/shared/form-field';
import {
  APPLICATION_TEXT_LIMITS,
  EMPTY_APPLICATION_DRAFT,
  canCreateApplication,
  useCreateApplication,
  withPosting,
  type ApplicationDraft,
} from '@/components/applications/use-create-application';
import { useJobPostingImport } from '@/components/applications/use-job-posting-import';
import { fadeInUp } from '@/lib/constants/animations';
import type { OnboardingAction } from './use-onboarding-wizard';

export function AddFirstJobStep({ dispatch }: { dispatch: React.Dispatch<OnboardingAction> }) {
  const t = useTranslations('onboarding.addJob');
  const [draft, setDraft] = useState<ApplicationDraft>(EMPTY_APPLICATION_DRAFT);
  const [pastedText, setPastedText] = useState('');
  const posting = useJobPostingImport((fields) => setDraft((current) => withPosting(current, fields)));
  const { create, saving, rejection, unexpectedFailure, isInvalid } = useCreateApplication(draft, {
    onCreated: () => dispatch({ type: 'JOB_ADDED' }),
    onFailed: () => dispatch({ type: 'JOB_ADD_FAILED' }),
  });
  const submitError = rejection ?? (unexpectedFailure ? t('submitError') : null);

  const canExtract = !posting.importing && (draft.url.trim().length > 0 || pastedText.trim().length > 0);

  function set<K extends keyof ApplicationDraft>(field: K, value: ApplicationDraft[K]): void {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function handleExtract() {
    if (!canExtract) return;
    void posting.start(draft.url.trim() ? { url: draft.url.trim() } : { text: pastedText.trim() });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void create();
  }

  function handleSkip() {
    if (saving) return;
    dispatch({ type: 'SKIP_JOB' });
  }

  return (
    <m.div {...fadeInUp} className="max-w-lg mx-auto px-4 py-8 md:py-12">
      <h2 className="font-display text-2xl font-bold text-foreground mb-2">{t('title')}</h2>
      <p className="text-muted-foreground text-sm mb-6">{t('subtitle')}</p>
      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label={t('company')} htmlFor="first-job-company" required>
          <Input
            id="first-job-company"
            aria-invalid={isInvalid('company') || undefined}
            maxLength={APPLICATION_TEXT_LIMITS.company}
            value={draft.company}
            onChange={(e) => set('company', e.target.value)}
            placeholder={t('companyPlaceholder')}
          />
        </FormField>
        <FormField label={t('role')} htmlFor="first-job-role" required>
          <Input
            id="first-job-role"
            aria-invalid={isInvalid('role') || undefined}
            maxLength={APPLICATION_TEXT_LIMITS.role}
            value={draft.role}
            onChange={(e) => set('role', e.target.value)}
            placeholder={t('rolePlaceholder')}
          />
        </FormField>
        <FormField label={t('url')} htmlFor="first-job-url">
          <Input
            id="first-job-url"
            type="url"
            aria-invalid={isInvalid('url') || undefined}
            maxLength={APPLICATION_TEXT_LIMITS.url}
            value={draft.url}
            onChange={(e) => set('url', e.target.value)}
            placeholder="https://..."
          />
        </FormField>
        <FormField label={t('pasteLabel')} htmlFor="first-job-posting">
          <Textarea
            id="first-job-posting"
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder={t('pastePlaceholder')}
            rows={3}
            className="min-h-0 text-sm"
          />
        </FormField>

        {posting.error && <p className="text-sm text-destructive">{t('extractError')}</p>}
        {submitError && (
          <p role="alert" className="text-sm text-destructive">
            {submitError}
          </p>
        )}

        {posting.imported && <p className="text-sm text-accent-link font-normal">{t('extractSuccess')}</p>}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canExtract}
          onClick={handleExtract}
          className="w-full"
        >
          {posting.importing ? t('extracting') : t('extract')}
        </Button>

        {posting.imported && (
          <div className="space-y-4 pt-2 border-t border-border">
            <FormField label={t('location')} htmlFor="first-job-location">
              <Input
                id="first-job-location"
                aria-invalid={isInvalid('location') || undefined}
                maxLength={APPLICATION_TEXT_LIMITS.location}
                value={draft.location}
                onChange={(e) => set('location', e.target.value)}
                placeholder={t('locationPlaceholder')}
              />
            </FormField>
            <FormField label={t('workMode')} htmlFor="first-job-work-mode">
              <select
                id="first-job-work-mode"
                value={draft.workMode}
                onChange={(e) => set('workMode', e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="">-</option>
                {(['remote', 'hybrid', 'on-site'] as const).map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`workModeOptions.${mode}`)}
                  </option>
                ))}
              </select>
            </FormField>
            <div>
              <p className="text-sm font-normal text-foreground mb-1.5">{t('salaryRange')}</p>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  type="number"
                  aria-label={t('salaryMin')}
                  aria-invalid={isInvalid('salaryMin') || undefined}
                  value={draft.salaryMin}
                  onChange={(e) => set('salaryMin', e.target.value)}
                  placeholder={t('salaryMin')}
                />
                <Input
                  type="number"
                  aria-label={t('salaryMax')}
                  aria-invalid={isInvalid('salaryMax') || undefined}
                  value={draft.salaryMax}
                  onChange={(e) => set('salaryMax', e.target.value)}
                  placeholder={t('salaryMax')}
                />
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2 pt-2">
          <Button type="submit" size="lg" disabled={!canCreateApplication(draft) || saving} className="w-full">
            {saving ? t('submitting') : t('submit')}
          </Button>
          <Button type="button" variant="outline" size="lg" className="w-full" disabled={saving} onClick={handleSkip}>
            {t('skip')}
          </Button>
        </div>
      </form>
    </m.div>
  );
}
