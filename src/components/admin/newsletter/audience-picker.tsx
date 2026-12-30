'use client';

import { useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import type { AudienceSegment } from '../../../../convex/lib/newsletterAudience';
import { Button } from '@/components/ui/button';
import { SEGMENTS } from '@/lib/career-diagnostic/engine';

const OPTIONS: readonly AudienceSegment[] = [...SEGMENTS, 'none'];

interface AudiencePickerProps {
  segments: readonly AudienceSegment[];
  onChange: (segments: AudienceSegment[]) => void;
}

const CHIP_CLASSES = 'rounded-full aria-pressed:border-accent aria-pressed:bg-accent/10';

/**
 * Who an edition goes to: every subscriber with valid marketing consent, or
 * only some diagnostic segments ("Todos", the default, clears them). Counts come from the server, consent filter
 * included, so the number shown is the number that will be sent.
 */
export function AudiencePicker({ segments, onChange }: AudiencePickerProps) {
  const t = useTranslations('admin.newsletter.editor.form');
  const tSegments = useTranslations('admin.diagnosticLeads');
  const preview = useQuery(api.newsletterEditions.previewAudience, { segments: [...segments] });

  function toggle(option: AudienceSegment): void {
    onChange(segments.includes(option) ? segments.filter((s) => s !== option) : [...segments, option]);
  }

  return (
    <div role="group" aria-label={t('audience.title')} className="space-y-3">
      <h3 className="text-sm font-bold text-foreground">{t('audience.title')}</h3>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={segments.length === 0}
          onClick={() => onChange([])}
          className={CHIP_CLASSES}
        >
          {t('audience.all')}
        </Button>
        {OPTIONS.map((option) => {
          const label = option === 'none' ? t('audience.none') : `${tSegments(`segments.${option}`)} (${option})`;
          const count = preview?.bySegment[option];
          return (
            <Button
              key={option}
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={segments.includes(option)}
              onClick={() => toggle(option)}
              className={CHIP_CLASSES}
            >
              {label}
              {count !== undefined && <span className="text-muted-foreground">{count}</span>}
            </Button>
          );
        })}
      </div>
      <p className="text-sm text-foreground">
        {preview
          ? t('audience.reach', { count: preview.recipients, everyone: segments.length === 0 ? 'yes' : 'no' })
          : t('audience.loading')}
      </p>
    </div>
  );
}

/** Recipients of the current selection, for the send confirmation. */
export function useAudienceRecipients(segments: readonly AudienceSegment[]): number | undefined {
  return useQuery(api.newsletterEditions.previewAudience, { segments: [...segments] })?.recipients;
}
