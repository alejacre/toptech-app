'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, fieldVariants } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormField } from '@/components/shared/form-field';
import { cn } from '@/lib/utils';
import type { SelfMappingPreferences, SelfMappingWorkMode } from '@/lib/ai/prompts/self-mapping-prompts';
import { CURRENCY_CODES } from '@/lib/salary/config';
import { SELF_MAPPING_INPUT_LIMITS } from '@/lib/self-mapping/input-limits';

const WORK_MODES: SelfMappingWorkMode[] = ['remote', 'hybrid', 'onsite', 'any'];

export const EMPTY_PREFERENCES: SelfMappingPreferences = {
  wants: '',
  avoid: '',
  workMode: 'any',
  currencyCode: 'EUR',
};

/** What the CV does not say: what you want, what never again, mode, place and salary. */
export function PreferencesForm({
  initial,
  busy,
  onSubmit,
  footer,
}: {
  initial: SelfMappingPreferences;
  busy: boolean;
  onSubmit: (preferences: SelfMappingPreferences) => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('tools.selfMapping.form');
  const [prefs, setPrefs] = useState(initial);
  const set = <K extends keyof SelfMappingPreferences>(key: K, value: SelfMappingPreferences[K]) =>
    setPrefs((prev) => ({ ...prev, [key]: value }));

  return (
    <form
      className="space-y-5 rounded-lg border border-border bg-card p-5 md:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...prefs, location: prefs.location?.trim() || undefined });
      }}
    >
      <h2 className="text-lg font-bold">{t('title')}</h2>
      <FormField label={t('wants')} hint={t('wantsHint')}>
        {(id) => (
          <Textarea
            id={id}
            rows={2}
            maxLength={SELF_MAPPING_INPUT_LIMITS.wants}
            value={prefs.wants}
            placeholder={t('wantsPlaceholder')}
            onChange={(e) => set('wants', e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('avoid')} hint={t('avoidHint')}>
        {(id) => (
          <Textarea
            id={id}
            rows={2}
            maxLength={SELF_MAPPING_INPUT_LIMITS.avoid}
            value={prefs.avoid}
            placeholder={t('avoidPlaceholder')}
            onChange={(e) => set('avoid', e.target.value)}
          />
        )}
      </FormField>
      <fieldset>
        <legend className="mb-2 text-sm font-normal text-foreground">{t('workMode')}</legend>
        <div className="flex flex-wrap gap-2">
          {WORK_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={prefs.workMode === mode}
              onClick={() => set('workMode', mode)}
              className={cn(
                'rounded-full border px-4 py-2 text-sm transition-colors max-md:min-h-11',
                prefs.workMode === mode ? 'border-accent bg-accent/10' : 'border-border bg-background',
              )}
            >
              {t(`modes.${mode}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-[1fr_1fr_auto]">
        <FormField label={t('location')}>
          {(id) => (
            <Input
              id={id}
              maxLength={SELF_MAPPING_INPUT_LIMITS.location}
              value={prefs.location ?? ''}
              placeholder={t('locationPlaceholder')}
              onChange={(e) => set('location', e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('salary')}>
          {(id) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={0}
              step={1000}
              value={prefs.targetSalary ?? ''}
              placeholder="38000"
              onChange={(e) => set('targetSalary', e.target.value ? Math.round(Number(e.target.value)) : undefined)}
            />
          )}
        </FormField>
        <FormField label={t('currency')} required>
          {(id) => (
            <select
              id={id}
              value={prefs.currencyCode}
              onChange={(e) => set('currencyCode', e.target.value)}
              className={cn(fieldVariants(), 'pr-8')}
            >
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          )}
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={busy}>
          {t('submit')} <ArrowRight aria-hidden />
        </Button>
        {footer}
      </div>
    </form>
  );
}
