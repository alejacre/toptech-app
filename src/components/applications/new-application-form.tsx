'use client';

import { useState } from 'react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { ChevronDown, Loader2 } from 'lucide-react';
import type { Id } from '../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormField } from '@/components/shared/form-field';
import { fadeInUp } from '@/lib/constants/animations';
import { PIPELINE_STATUSES, type JobStatus } from '@/lib/types/job-tracker';
import { cn } from '@/lib/utils';
import { OfferQualityChecklist } from './offer-quality-checklist';
import {
  APPLICATION_TEXT_LIMITS,
  EMPTY_APPLICATION_DRAFT,
  canCreateApplication,
  useCreateApplication,
  withPosting,
  type ApplicationDraft,
} from './use-create-application';
import { useJobPostingImport } from './use-job-posting-import';

const FIELD_CLASS = 'h-10 py-2 px-3 sm:text-sm';

/** The tracker's "Añadir oferta" form: import a posting, review it, save it. */
export function NewApplicationForm({
  onCreated,
  onCancel,
}: {
  onCreated: (id: Id<'jobApplications'>) => void;
  onCancel: () => void;
}) {
  const tJob = useTranslations('tools.jobTracker');
  const tDialog = useTranslations('common.dialog');
  const [draft, setDraft] = useState<ApplicationDraft>(EMPTY_APPLICATION_DRAFT);
  const [importInput, setImportInput] = useState('');
  const [importMode, setImportMode] = useState<'url' | 'text'>('url');

  const posting = useJobPostingImport((fields) =>
    setDraft((current) => ({
      ...withPosting(current, fields),
      url: importMode === 'url' ? importInput.trim() : current.url,
    })),
  );
  const { create, saving, rejection, unexpectedFailure, isInvalid } = useCreateApplication(draft, { onCreated });
  const failureMessage = rejection ?? (unexpectedFailure ? tJob('tracking.error') : null);

  function set<K extends keyof ApplicationDraft>(field: K, value: ApplicationDraft[K]): void {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function editImportInput(value: string): void {
    setImportInput(value);
    posting.resetFeedback();
  }

  function startImport(): void {
    const input = importInput.trim();
    if (!input) return;
    void posting.start(importMode === 'url' ? { url: input } : { text: input });
  }

  return (
    <m.div {...fadeInUp} className="bg-card border border-border rounded-lg overflow-hidden mb-3">
      <div className="px-4 pt-4 pb-3 space-y-2 border-b border-border">
        <div className="flex items-center gap-2">
          <div className="flex gap-0.5 p-0.5 bg-muted rounded-lg">
            {(['url', 'text'] as const).map((mode) => (
              <Button
                key={mode}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setImportMode(mode);
                  posting.resetFeedback();
                }}
                className={cn(
                  'min-h-8 h-auto transition-colors',
                  importMode === mode
                    ? 'bg-background text-foreground shadow-sm hover:bg-background'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tJob(`import.toggle${mode === 'url' ? 'Url' : 'Text'}`)}
              </Button>
            ))}
          </div>
          {posting.imported && <span className="text-xs text-success ml-1">{tJob('import.success')}</span>}
        </div>

        <div className="flex gap-2">
          {importMode === 'url' ? (
            <Input
              aria-label={tJob('import.urlPlaceholder')}
              placeholder={tJob('import.urlPlaceholder')}
              value={importInput}
              onChange={(e) => editImportInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) startImport();
              }}
              className="h-10 sm:h-8 sm:text-xs"
            />
          ) : (
            <Textarea
              aria-label={tJob('import.textPlaceholder')}
              placeholder={tJob('import.textPlaceholder')}
              value={importInput}
              onChange={(e) => editImportInput(e.target.value)}
              className="min-h-20 resize-none sm:text-xs"
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={startImport}
            disabled={posting.importing || !importInput.trim()}
            className="gap-1.5 flex-shrink-0 self-start"
          >
            {posting.importing ? (
              <>
                <Loader2 className="size-3 animate-spin" />
                {tJob('import.extracting')}
              </>
            ) : (
              tJob('import.extractBtn')
            )}
          </Button>
        </div>

        {posting.error && (
          <p className="text-xs text-destructive">
            {tJob(posting.error === 'fetch' ? 'import.errorFetch' : 'import.errorGeneric')}
          </p>
        )}
      </div>

      <div className="px-4 py-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label={tJob('fields.company')} htmlFor="new-job-company" required>
            <Input
              id="new-job-company"
              aria-invalid={isInvalid('company') || undefined}
              required
              maxLength={APPLICATION_TEXT_LIMITS.company}
              placeholder={tJob('fields.companyPlaceholder')}
              value={draft.company}
              onChange={(e) => set('company', e.target.value)}
              className={FIELD_CLASS}
            />
          </FormField>
          <FormField label={tJob('fields.role')} htmlFor="new-job-role" required>
            <Input
              id="new-job-role"
              aria-invalid={isInvalid('role') || undefined}
              required
              maxLength={APPLICATION_TEXT_LIMITS.role}
              placeholder={tJob('fields.rolePlaceholder')}
              value={draft.role}
              onChange={(e) => set('role', e.target.value)}
              className={FIELD_CLASS}
            />
          </FormField>
          <FormField label={tJob('fields.location')} htmlFor="new-job-location">
            <Input
              id="new-job-location"
              aria-invalid={isInvalid('location') || undefined}
              maxLength={APPLICATION_TEXT_LIMITS.location}
              placeholder={tJob('fields.locationPlaceholder')}
              value={draft.location}
              onChange={(e) => set('location', e.target.value)}
              className={FIELD_CLASS}
            />
          </FormField>
          <FormField label={tJob('fields.status')} htmlFor="new-job-status" required>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  id="new-job-status"
                  type="button"
                  variant="outline"
                  className="w-full justify-between border-input bg-background shadow-none hover:bg-background"
                >
                  {tJob(`status.${draft.status}`)}
                  <ChevronDown className="size-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[var(--radix-dropdown-menu-trigger-width)]">
                <DropdownMenuRadioGroup
                  value={draft.status}
                  onValueChange={(value) => set('status', value as JobStatus)}
                >
                  {PIPELINE_STATUSES.map((s) => (
                    <DropdownMenuRadioItem key={s} value={s}>
                      {tJob(`status.${s}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </FormField>
          {(draft.salaryMin || draft.salaryMax) && (
            <>
              <FormField label={tJob('fields.salaryMin')} htmlFor="new-job-salary-min">
                <Input
                  id="new-job-salary-min"
                  aria-invalid={isInvalid('salaryMin') || undefined}
                  type="number"
                  value={draft.salaryMin}
                  onChange={(e) => set('salaryMin', e.target.value)}
                  className={FIELD_CLASS}
                />
              </FormField>
              <FormField label={tJob('fields.salaryMax')} htmlFor="new-job-salary-max">
                <Input
                  id="new-job-salary-max"
                  aria-invalid={isInvalid('salaryMax') || undefined}
                  type="number"
                  value={draft.salaryMax}
                  onChange={(e) => set('salaryMax', e.target.value)}
                  className={FIELD_CLASS}
                />
              </FormField>
            </>
          )}
        </div>
        <FormField label={tJob('fields.jobDescription')} htmlFor="new-job-description">
          <Textarea
            id="new-job-description"
            aria-invalid={isInvalid('jobDescription') || undefined}
            rows={4}
            maxLength={APPLICATION_TEXT_LIMITS.jobDescription}
            placeholder={tJob('fields.jobDescriptionPlaceholder')}
            value={draft.jobDescription}
            onChange={(e) => set('jobDescription', e.target.value)}
            className="text-sm leading-normal"
          />
        </FormField>
        <FormField label={tJob('fields.url')} htmlFor="new-job-url">
          <Input
            id="new-job-url"
            aria-invalid={isInvalid('url') || undefined}
            type="url"
            inputMode="url"
            maxLength={APPLICATION_TEXT_LIMITS.url}
            placeholder={tJob('fields.urlPlaceholder')}
            value={draft.url}
            onChange={(e) => set('url', e.target.value)}
            className={FIELD_CLASS}
          />
        </FormField>
        <OfferQualityChecklist description={draft.jobDescription} url={draft.url} />
        <label htmlFor="new-job-referral" className="flex items-center gap-2 text-sm text-foreground w-fit">
          <Checkbox
            id="new-job-referral"
            checked={draft.referral}
            onCheckedChange={(referral) => set('referral', referral)}
          />
          {tJob('fields.referral')}
        </label>
        {failureMessage && (
          <p role="alert" className="text-xs text-destructive">
            {failureMessage}
          </p>
        )}
        <div className="flex gap-2 justify-end">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {tDialog('cancel')}
          </Button>
          <Button size="sm" onClick={() => void create()} disabled={saving || !canCreateApplication(draft)}>
            {saving ? tJob('saving') : tJob('saveJob')}
          </Button>
        </div>
      </div>
    </m.div>
  );
}
