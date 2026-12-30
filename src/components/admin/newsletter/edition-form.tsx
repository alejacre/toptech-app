'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Calendar, Eye, Plus, Save, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { AdminPanel } from '@/components/admin/admin-panel';
import type { AudienceSegment } from '../../../../convex/lib/newsletterAudience';
import { AudiencePicker, useAudienceRecipients } from './audience-picker';

// Default objects extracted to prevent new allocations on each render
const DEFAULT_TIP_OF_THE_WEEK = { title: '', content: '' } as const;
const DEFAULT_FEATURED_RESOURCE = {
  title: '',
  description: '',
  url: '',
  type: 'guide' as const,
};
const DEFAULT_MOTIVATIONAL_QUOTE = { quote: '', author: '' } as const;
const RESOURCE_TYPES = ['guide', 'template', 'tool'] as const;
/** What the server accepts for the inbox line. */
const PREVIEW_TEXT_MAX = 150;
/** An inbox line inferred from the tip title stays short; a written one is kept as typed. */
const INFERRED_PREVIEW_MAX = 100;

export interface EditionFormData {
  title: string;
  previewText: string;
  tipOfTheWeek: {
    title: string;
    content: string;
  };
  featuredResource: {
    title: string;
    description: string;
    url: string;
    type: 'template' | 'guide' | 'tool';
  };
  motivationalQuote: {
    quote: string;
    author: string;
  };
  communityHighlight?: {
    content: string;
  };
  ctaSection?: {
    title: string;
    buttonText: string;
    url: string;
  };
  scheduledFor?: number;
  /** Absent = every subscriber with marketing consent. */
  audience?: { segments: AudienceSegment[] };
}

interface EditionFormProps {
  initialData?: Partial<EditionFormData>;
  onSave: (data: EditionFormData, action: 'draft' | 'schedule' | 'send') => Promise<void>;
  onPreview: (data: EditionFormData) => void;
  isSaving: boolean;
  readOnly?: boolean;
}

/** One block of the email inside the content card: a heading, its fields, and an optional remove action. */
function EmailSection({
  title,
  onRemove,
  children,
}: {
  title: string;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations('admin.newsletter.editor.form');
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId} className="space-y-3 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-bold text-foreground">
          {title}
        </h3>
        {onRemove && (
          <Button type="button" variant="ghost" size="icon-sm" onClick={onRemove} aria-label={t('removeSection')}>
            <X className="size-4" />
          </Button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Labelled admin fields of the form; every one is the dense `sm` field. */
function LabeledInput({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & Omit<React.ComponentProps<typeof Input>, 'size'>) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-sm font-normal text-foreground">
          {label}
        </label>
        {hint && <InfoTip text={hint} />}
      </div>
      <Input id={id} size="sm" {...props} />
    </div>
  );
}

function LabeledTextarea({
  label,
  rows = 3,
  ...props
}: { label: string; rows?: number } & Omit<React.ComponentProps<typeof Textarea>, 'size'>) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-normal text-foreground">
        {label}
      </label>
      <Textarea id={id} size="sm" {...props} rows={rows} className="min-h-0 resize-none" />
    </div>
  );
}

/** One-click choice chip; the pressed state carries the selection. */
function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-pressed={pressed}
      onClick={onClick}
      className="rounded-full aria-pressed:border-accent aria-pressed:bg-accent/10"
    >
      {children}
    </Button>
  );
}

/**
 * `datetime-local` values are wall-clock time with no zone, and `new Date(value)` parses them
 * as local time, so the value is built from the local getters too (toISOString would be UTC).
 */
function toDateTimeLocalValue(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function EditionForm({ initialData, onSave, onPreview, isSaving, readOnly = false }: EditionFormProps) {
  const t = useTranslations('admin.newsletter.editor.form');
  const [formData, setFormData] = useState<EditionFormData>({
    title: initialData?.title ?? '',
    previewText: initialData?.previewText ?? '',
    tipOfTheWeek: initialData?.tipOfTheWeek ?? DEFAULT_TIP_OF_THE_WEEK,
    featuredResource: initialData?.featuredResource ?? DEFAULT_FEATURED_RESOURCE,
    motivationalQuote: initialData?.motivationalQuote ?? DEFAULT_MOTIVATIONAL_QUOTE,
    communityHighlight: initialData?.communityHighlight,
    ctaSection: initialData?.ctaSection,
    scheduledFor: initialData?.scheduledFor,
  });

  // The inbox line is rare to tune: folded until asked for, inferred from the tip otherwise.
  const [showPreviewText, setShowPreviewText] = useState(!!initialData?.previewText);
  const [segments, setSegments] = useState<AudienceSegment[]>(initialData?.audience?.segments ?? []);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const recipients = useAudienceRecipients(segments);
  const scheduleId = useId();
  const [when, setWhen] = useState<'now' | 'later'>(initialData?.scheduledFor ? 'later' : 'now');
  const [scheduledDate, setScheduledDate] = useState<string>(
    initialData?.scheduledFor ? toDateTimeLocalValue(initialData.scheduledFor) : '',
  );

  const updateField = <K extends keyof EditionFormData>(field: K, value: EditionFormData[K]) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const updateNestedField = <K extends keyof EditionFormData>(field: K, nestedField: string, value: string) => {
    setFormData((prev) => ({
      ...prev,
      [field]: {
        ...(prev[field] as Record<string, unknown>),
        [nestedField]: value,
      },
    }));
  };

  /** What is saved and previewed: the inbox line falls back to the tip title. */
  const contentData = (): EditionFormData => ({
    ...formData,
    previewText: formData.previewText.trim() || formData.tipOfTheWeek.title.trim().slice(0, INFERRED_PREVIEW_MAX),
  });

  const handleSubmit = async (action: 'draft' | 'schedule' | 'send') => {
    await onSave(
      {
        ...contentData(),
        scheduledFor: when === 'later' && scheduledDate ? new Date(scheduledDate).getTime() : undefined,
        audience: segments.length ? { segments } : undefined,
      },
      action,
    );
  };

  const isValid =
    formData.title &&
    formData.tipOfTheWeek.title &&
    formData.tipOfTheWeek.content &&
    formData.featuredResource.title &&
    formData.featuredResource.description &&
    formData.featuredResource.url &&
    formData.motivationalQuote.quote &&
    formData.motivationalQuote.author;

  const showCommunity = formData.communityHighlight !== undefined;
  const showCta = formData.ctaSection !== undefined;

  return (
    <div className="space-y-4">
      {/* A sent edition is shown, not edited: every field and chip is disabled at once. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
        <AdminPanel title={t('content')}>
          <div className="space-y-4">
            <div className="space-y-3">
              <LabeledInput
                label={t('title.label')}
                placeholder={t('title.placeholder')}
                value={formData.title}
                onChange={(e) => updateField('title', e.target.value)}
                required
              />
              {showPreviewText ? (
                <LabeledInput
                  label={t('previewText.label')}
                  hint={t('previewText.hint')}
                  placeholder={t('previewText.placeholder')}
                  value={formData.previewText}
                  onChange={(e) => updateField('previewText', e.target.value)}
                  maxLength={PREVIEW_TEXT_MAX}
                />
              ) : (
                <Button type="button" variant="link" size="sm" onClick={() => setShowPreviewText(true)}>
                  {t('previewText.add')}
                </Button>
              )}
            </div>

            <EmailSection title={t('sections.tip')}>
              <LabeledInput
                label={t('tipTitle.label')}
                placeholder={t('tipTitle.placeholder')}
                value={formData.tipOfTheWeek.title}
                onChange={(e) => updateNestedField('tipOfTheWeek', 'title', e.target.value)}
                required
              />
              <LabeledTextarea
                label={t('tipContent.label')}
                placeholder={t('tipContent.placeholder')}
                value={formData.tipOfTheWeek.content}
                onChange={(e) => updateNestedField('tipOfTheWeek', 'content', e.target.value)}
                rows={4}
                required
              />
            </EmailSection>

            <EmailSection title={t('sections.resource')}>
              <div role="group" aria-label={t('resourceType.label')} className="flex flex-wrap gap-2">
                {RESOURCE_TYPES.map((type) => (
                  <Chip
                    key={type}
                    pressed={formData.featuredResource.type === type}
                    onClick={() => updateNestedField('featuredResource', 'type', type)}
                  >
                    {t(`resourceTypes.${type}`)}
                  </Chip>
                ))}
              </div>
              <LabeledInput
                label={t('resourceTitle.label')}
                placeholder={t('resourceTitle.placeholder')}
                value={formData.featuredResource.title}
                onChange={(e) => updateNestedField('featuredResource', 'title', e.target.value)}
                required
              />
              <LabeledTextarea
                label={t('resourceDescription.label')}
                placeholder={t('resourceDescription.placeholder')}
                value={formData.featuredResource.description}
                onChange={(e) => updateNestedField('featuredResource', 'description', e.target.value)}
                rows={2}
                required
              />
              <LabeledInput
                label={t('resourceUrl.label')}
                type="url"
                placeholder={t('urlPlaceholder')}
                value={formData.featuredResource.url}
                onChange={(e) => updateNestedField('featuredResource', 'url', e.target.value)}
                required
              />
            </EmailSection>

            <EmailSection title={t('sections.quote')}>
              <LabeledTextarea
                label={t('quote.label')}
                placeholder={t('quote.placeholder')}
                value={formData.motivationalQuote.quote}
                onChange={(e) => updateNestedField('motivationalQuote', 'quote', e.target.value)}
                rows={2}
                required
              />
              <LabeledInput
                label={t('author.label')}
                placeholder={t('author.placeholder')}
                value={formData.motivationalQuote.author}
                onChange={(e) => updateNestedField('motivationalQuote', 'author', e.target.value)}
                required
              />
            </EmailSection>

            {showCommunity && (
              <EmailSection
                title={t('sections.community')}
                onRemove={readOnly ? undefined : () => updateField('communityHighlight', undefined)}
              >
                <LabeledTextarea
                  label={t('communityContent.label')}
                  placeholder={t('communityContent.placeholder')}
                  value={formData.communityHighlight?.content ?? ''}
                  onChange={(e) => updateField('communityHighlight', { content: e.target.value })}
                  rows={3}
                />
              </EmailSection>
            )}

            {showCta && (
              <EmailSection
                title={t('sections.cta')}
                onRemove={readOnly ? undefined : () => updateField('ctaSection', undefined)}
              >
                <LabeledInput
                  label={t('ctaTitle.label')}
                  placeholder={t('ctaTitle.placeholder')}
                  value={formData.ctaSection?.title ?? ''}
                  onChange={(e) => updateNestedField('ctaSection', 'title', e.target.value)}
                />
                <LabeledInput
                  label={t('ctaButton.label')}
                  placeholder={t('ctaButton.placeholder')}
                  value={formData.ctaSection?.buttonText ?? ''}
                  onChange={(e) => updateNestedField('ctaSection', 'buttonText', e.target.value)}
                />
                <LabeledInput
                  label={t('ctaUrl.label')}
                  type="url"
                  placeholder={t('urlPlaceholder')}
                  value={formData.ctaSection?.url ?? ''}
                  onChange={(e) => updateNestedField('ctaSection', 'url', e.target.value)}
                />
              </EmailSection>
            )}

            {!readOnly && (!showCommunity || !showCta) && (
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {!showCommunity && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => updateField('communityHighlight', { content: '' })}
                  >
                    <Plus className="size-4" />
                    {t('sections.community')}
                  </Button>
                )}
                {!showCta && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => updateField('ctaSection', { title: '', buttonText: '', url: '' })}
                  >
                    <Plus className="size-4" />
                    {t('sections.cta')}
                  </Button>
                )}
              </div>
            )}
          </div>
        </AdminPanel>

        <AdminPanel title={t('delivery')}>
          <div className="space-y-4">
            <AudiencePicker segments={segments} onChange={setSegments} />

            {!readOnly && (
              <div role="group" aria-label={t('schedule.label')} className="space-y-3 border-t border-border pt-4">
                <h3 className="text-sm font-bold text-foreground">{t('schedule.label')}</h3>
                <div className="flex flex-wrap gap-2">
                  <Chip pressed={when === 'now'} onClick={() => setWhen('now')}>
                    {t('schedule.now')}
                  </Chip>
                  <Chip pressed={when === 'later'} onClick={() => setWhen('later')}>
                    {t('schedule.later')}
                  </Chip>
                </div>
                {when === 'later' && (
                  <div className="space-y-1.5">
                    <label htmlFor={scheduleId} className="block text-sm font-normal text-foreground">
                      {t('schedule.dateLabel')}
                    </label>
                    <Input
                      id={scheduleId}
                      size="sm"
                      type="datetime-local"
                      value={scheduledDate}
                      onChange={(e) => setScheduledDate(e.target.value)}
                      className="sm:max-w-xs"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </AdminPanel>
      </fieldset>

      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={() => onPreview(contentData())} disabled={!isValid}>
          <Eye className="size-4" />
          {t('actions.preview')}
        </Button>
        {!readOnly && (
          <>
            <div className="flex-1" />
            <Button
              type="button"
              variant="outline"
              onClick={() => handleSubmit('draft')}
              disabled={isSaving || !isValid}
            >
              <Save className="size-4" />
              {t('actions.saveDraft')}
            </Button>
            {when === 'later' ? (
              <Button
                type="button"
                onClick={() => handleSubmit('schedule')}
                disabled={isSaving || !isValid || !scheduledDate}
              >
                <Calendar className="size-4" />
                {t('actions.schedule')}
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => setConfirmingSend(true)}
                disabled={isSaving || !isValid || recipients === undefined}
              >
                <Send className="size-4" />
                {t('actions.sendNow')}
              </Button>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmingSend}
        onOpenChange={setConfirmingSend}
        title={t('audience.confirmSend.title')}
        description={t('audience.confirmSend.description', { count: recipients ?? 0 })}
        confirmLabel={t('audience.confirmSend.confirm', { count: recipients ?? 0 })}
        variant="default"
        onConfirm={() => void handleSubmit('send')}
      />
    </div>
  );
}
