'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Crown, Mic } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { FormField } from '@/components/shared/form-field';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { ToolLaunchConsent } from '@/components/tools/tool-launch-consent';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { analytics } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import { SENIORITY_VALUES, type SeniorityLevel } from '@/lib/constants/form-options';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import { companyLabel } from '@/lib/voice-interview/companies';
import type { VoiceCallConfig } from '@/lib/voice-interview/session-request';
import {
  VOICE_COMPANY_NAME_MAX_CHARS,
  VOICE_INTERVIEW_LANGUAGES,
  VOICE_INTERVIEW_LENGTHS,
  VOICE_INTERVIEW_TYPES,
  VOICE_ROLE_MAX_CHARS,
  type VoiceInterviewLanguage,
  type VoiceInterviewLength,
  type VoiceInterviewType,
} from '../../../convex/lib/voiceInterviewValidators';
import { CompanyPillSelector } from './company-pill-selector';
import { MicCheck } from './mic-check';
import { ContextLine, InterviewContextPicker } from './interview-context-picker';
import {
  applicationPrefill,
  isTrialQuota,
  quotaState,
  resolveCv,
  type CvChoice,
  type InterviewContext,
  type SetupDefaults,
  type SetupValues,
  type VoiceQuota,
} from './lib/setup-defaults';

interface VoiceInterviewSetupProps {
  defaults: SetupDefaults;
  /** undefined while loading. */
  quota: VoiceQuota | null | undefined;
  /** Candidaturas and CVs Marina can read; undefined while loading. */
  context?: InterviewContext | null;
  onStart: (config: VoiceCallConfig) => void;
}

type Touched = Partial<Record<keyof SetupValues, boolean>>;

interface ChoiceGroupProps<T extends string | number> {
  name: string;
  legend: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  renderLabel: (value: T) => React.ReactNode;
  className?: string;
  optionClassName?: string;
}

/** Native radio group styled as selectable tiles: arrow keys and screen readers work as expected. */
function ChoiceGroup<T extends string | number>({
  name,
  legend,
  options,
  value,
  onChange,
  renderLabel,
  className,
  optionClassName,
}: ChoiceGroupProps<T>) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm text-foreground">{legend}</legend>
      <div className={cn('grid gap-2', className)}>
        {options.map((option) => {
          const id = `${name}-${option}`;
          const checked = option === value;
          return (
            <div key={option} className="relative">
              <input
                type="radio"
                id={id}
                name={name}
                value={String(option)}
                checked={checked}
                onChange={() => onChange(option)}
                className="peer sr-only"
              />
              <label
                htmlFor={id}
                className={cn(
                  'flex h-full min-h-11 cursor-pointer flex-col justify-center rounded-lg border px-3 py-2.5 text-sm transition-colors',
                  'peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background',
                  checked
                    ? 'border-accent bg-accent/10 text-foreground'
                    : 'border-border bg-secondary text-foreground hover:border-accent/50',
                  optionClassName,
                )}
              >
                {renderLabel(option)}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Off by default: a real interview gives no feedback until the end. */
function LiveFeedbackSwitch({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  const t = useTranslations('tools.mockInterview.setup');
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="block cursor-pointer text-sm font-bold text-foreground">
          {t('liveFeedbackLabel')}
        </label>
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground text-pretty">
          {t('liveFeedbackHint')}
        </p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-hint`}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200 motion-reduce:transition-none',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          'before:absolute before:-inset-2',
          checked ? 'border-accent bg-accent' : 'border-border bg-background',
        )}
      >
        <span
          className={cn(
            'inline-block size-5 rounded-full shadow-sm transition-transform duration-200 motion-reduce:transition-none',
            checked ? 'translate-x-6 bg-accent-foreground' : 'translate-x-1 bg-muted-foreground',
          )}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

function QuotaLine({ quota, durationMinutes }: { quota: VoiceQuota; durationMinutes: number }) {
  const t = useTranslations('tools.mockInterview.setup');
  const state = quotaState(quota, durationMinutes);
  if (state.kind === 'exhausted') return null;
  return (
    <p className="text-sm text-foreground">
      {state.kind === 'unlimited'
        ? t('quotaUnlimited')
        : isTrialQuota(quota)
          ? t('quotaTrial', { total: PLAN_LIMITS_DISPLAY.free.mockInterview, minutes: state.remainingMinutes })
          : t('quotaRemaining', { minutes: state.remainingMinutes })}
      {state.kind === 'available' && state.capMinutes !== null && !isTrialQuota(quota) && (
        <span className="block text-muted-foreground">{t('quotaCap', { minutes: state.capMinutes })}</span>
      )}
    </p>
  );
}

function OutOfMinutes({ trial }: { trial: boolean }) {
  const t = useTranslations('tools.mockInterview.setup');
  const track = useJobSearchEvents();
  const tracked = useRef(false);
  useEffect(() => {
    if (tracked.current) return;
    tracked.current = true;
    analytics.voiceInterviewMinutesExhausted();
    track('paywall_viewed', { surface: 'tool', feature: 'interview' });
  }, [track]);

  return (
    <div className="text-center">
      <h3 className="mb-1 font-display text-lg font-bold text-foreground">
        {trial ? t('exhaustedTrialTitle', { total: PLAN_LIMITS_DISPLAY.free.mockInterview }) : t('exhaustedTitle')}
      </h3>
      <p className="mb-4 text-sm text-muted-foreground text-pretty">
        {trial ? t('exhaustedTrialBody', { minutes: PLAN_LIMITS_DISPLAY.pro.mockInterview }) : t('exhaustedBody')}
      </p>
      <Button asChild size="lg" className="gap-2">
        <Link href="/pricing" onClick={() => track('upgrade_started', { surface: 'paywall', feature: 'interview' })}>
          <Crown className="size-4" />
          {t('exhaustedCta')}
        </Link>
      </Button>
    </div>
  );
}

type UpdateField = <K extends keyof SetupValues>(key: K, value: SetupValues[K]) => void;

interface SetupRowProps {
  /** Shown while closed: what the call will use. */
  summary: React.ReactNode;
  /** What "Cambiar" opens, for screen readers. */
  changeLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Something the call needs is missing, so the row cannot close yet. */
  incomplete?: boolean;
  children: React.ReactNode;
}

/** One decision of the setup: its summary with "Cambiar", which opens the fields in place. */
function SetupRow({ summary, changeLabel, open, onOpenChange, incomplete = false, children }: SetupRowProps) {
  const t = useTranslations('tools.mockInterview.setup');
  const fieldsRef = useRef<HTMLDivElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  // Only a press moves the focus: a row that opens by itself must not take it.
  const pressed = useRef(false);

  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (open ? fieldsRef : changeRef).current?.focus();
  }, [open]);

  const toggle = (next: boolean) => {
    pressed.current = true;
    onOpenChange(next);
  };

  return (
    <div className="border-b border-border pb-5 md:pb-6">
      {open ? (
        <div
          ref={fieldsRef}
          role="group"
          aria-label={changeLabel}
          tabIndex={-1}
          className="space-y-6 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-8 focus-visible:ring-offset-card"
        >
          {children}
          {!incomplete && (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => toggle(false)}>
              {t('contextDone')}
            </Button>
          )}
        </div>
      ) : (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">{summary}</div>
          <Button
            ref={changeRef}
            type="button"
            variant="ghost"
            className="-my-2 min-h-11 shrink-0 text-accent-link hover:text-accent-link"
            aria-label={changeLabel}
            aria-expanded={false}
            onClick={() => toggle(true)}
          >
            {t('contextChange')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Company and role: from the application when there is one, else chosen here. */
function WhoFields({ values, update }: { values: SetupValues; update: UpdateField }) {
  const t = useTranslations('tools.mockInterview');
  const tSetup = useTranslations('tools.mockInterview.setup');
  return (
    <>
      {!values.applicationId && (
        <section aria-labelledby="voice-setup-company" className="space-y-4">
          <h2 id="voice-setup-company" className="text-sm font-bold text-foreground">
            {tSetup('companyTitle')}
          </h2>
          <CompanyPillSelector
            selected={values.company}
            onSelect={(company: CompanyType) => update('company', company)}
          />
          {values.company === 'general' && (
            <FormField label={t('companyNameLabel')}>
              {(id) => (
                <Input
                  id={id}
                  value={values.companyName}
                  maxLength={VOICE_COMPANY_NAME_MAX_CHARS}
                  placeholder={t('companyNamePlaceholder')}
                  autoComplete="organization"
                  onChange={(event) => update('companyName', event.target.value)}
                />
              )}
            </FormField>
          )}
        </section>
      )}

      <FormField label={tSetup('roleLabel')} required>
        {(id) => (
          <Input
            id={id}
            value={values.role}
            maxLength={VOICE_ROLE_MAX_CHARS}
            required
            aria-required="true"
            placeholder={tSetup('rolePlaceholder')}
            autoComplete="organization-title"
            onChange={(event) => update('role', event.target.value)}
          />
        )}
      </FormField>
    </>
  );
}

/** Type, level, length, language and live tips. */
function HowFields({
  values,
  update,
  trial,
}: {
  values: SetupValues;
  update: UpdateField;
  /** Free trial: each call takes what is left of its minutes, so there is no length to pick. */
  trial: boolean;
}) {
  const t = useTranslations('tools.mockInterview');
  const tSetup = useTranslations('tools.mockInterview.setup');
  return (
    <>
      <ChoiceGroup<VoiceInterviewType>
        name="voice-interview-type"
        legend={tSetup('typeLabel')}
        options={VOICE_INTERVIEW_TYPES}
        value={values.interviewType}
        onChange={(value) => update('interviewType', value)}
        className="sm:grid-cols-3"
        renderLabel={(value) => (
          <>
            <span className="font-bold">{t(`interviewTypes.${value}.label`)}</span>
            <span className="text-xs text-muted-foreground">{t(`interviewTypes.${value}.description`)}</span>
          </>
        )}
      />

      <div className={cn('grid gap-6', !trial && 'md:grid-cols-2')}>
        {!trial && (
          <ChoiceGroup<VoiceInterviewLength>
            name="voice-interview-length"
            legend={tSetup('lengthLabel')}
            options={VOICE_INTERVIEW_LENGTHS}
            value={values.durationMinutes}
            onChange={(value) => update('durationMinutes', value)}
            className="grid-cols-3"
            optionClassName="items-center font-bold tabular-nums"
            renderLabel={(value) => tSetup('lengthOption', { minutes: value })}
          />
        )}
        <ChoiceGroup<VoiceInterviewLanguage>
          name="voice-interview-language"
          legend={tSetup('languageLabel')}
          options={VOICE_INTERVIEW_LANGUAGES}
          value={values.language}
          onChange={(value) => update('language', value)}
          className="grid-cols-2 sm:grid-cols-4"
          optionClassName="items-center"
          renderLabel={(value) => <span lang={value}>{t(`languages.${value}`)}</span>}
        />
      </div>

      <FormField label={tSetup('seniorityLabel')}>
        {(id) => (
          <NativeSelect
            id={id}
            variant="ghost"
            value={values.seniority ?? ''}
            onChange={(event) => update('seniority', (event.target.value || null) as SeniorityLevel | null)}
          >
            <option value="">{tSetup('seniorityAny')}</option>
            {SENIORITY_VALUES.map((level) => (
              <option key={level} value={level}>
                {t(`seniority.${level}.label`)}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>

      <LiveFeedbackSwitch checked={values.liveFeedback} onChange={(on) => update('liveFeedback', on)} />
    </>
  );
}

/** "Mixta, 15 min, Español, Senior": the choices of `HowFields` in one line. */
function HowSummary({ values, trial }: { values: SetupValues; trial: boolean }) {
  const t = useTranslations('tools.mockInterview');
  const tSetup = useTranslations('tools.mockInterview.setup');
  return (
    <p className="text-foreground">
      {[
        t(`interviewTypes.${values.interviewType}.label`),
        !trial && tSetup('lengthOption', { minutes: values.durationMinutes }),
        t(`languages.${values.language}`),
        values.seniority && t(`seniority.${values.seniority}.label`),
        values.liveFeedback && tSetup('liveFeedbackLabel'),
      ]
        .filter(Boolean)
        .join(', ')}
    </p>
  );
}

/** Consent and the start button (inline on desktop; the mobile one is in the sticky bar). */
function StartSection({
  consent,
  onConsentChange,
  missing,
  canStart,
}: {
  consent: boolean;
  onConsentChange: (checked: boolean) => void;
  /** What the call still needs before it can start. */
  missing: 'company' | 'role' | null;
  canStart: boolean;
}) {
  const tSetup = useTranslations('tools.mockInterview.setup');
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{tSetup('privacy')}</p>
      <ToolLaunchConsent id="voice-interview-consent" checked={consent} onChange={onConsentChange} />
      {missing && (
        <p className="text-xs text-muted-foreground" id="voice-setup-missing">
          {tSetup(missing === 'company' ? 'companyRequired' : 'roleRequired')}
        </p>
      )}
      <Button
        type="submit"
        size="lg"
        disabled={!canStart}
        aria-describedby={missing ? 'voice-setup-missing' : undefined}
        className="hidden w-full gap-2 md:flex"
      >
        <Mic className="size-4" />
        {tSetup('start')}
      </Button>
    </div>
  );
}

/**
 * Setup of a voice interview, ready to start: one line for the job and one for
 * the format, prefilled from the candidatura or the profile. "Cambiar" opens
 * the fields of a line; the job line is open by itself until it has a company
 * and a role.
 */
export function VoiceInterviewSetup({ defaults, quota, context, onStart }: VoiceInterviewSetupProps) {
  const tSetup = useTranslations('tools.mockInterview.setup');

  const [values, setValues] = useState<SetupValues>(defaults);
  const [touched, setTouched] = useState<Touched>({});
  const [consent, setConsent] = useState(false);
  const [appliedSource, setAppliedSource] = useState(defaults.source);
  const [whoOpen, setWhoOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);

  // Prefill can arrive after the first render: apply it to the fields the user has not touched.
  if (defaults.source !== appliedSource) {
    setAppliedSource(defaults.source);
    setValues((current) => {
      const next = { ...current };
      for (const key of Object.keys(current) as (keyof SetupValues)[]) {
        if (!touched[key]) (next as Record<string, unknown>)[key] = defaults[key];
      }
      return next;
    });
  }

  const update = <K extends keyof SetupValues>(key: K, value: SetupValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setTouched((current) => ({ ...current, [key]: true }));
  };

  /** A field of the job line: it stays open while the person fills it in. */
  const updateWho: UpdateField = (key, value) => {
    setWhoOpen(true);
    update(key, value);
  };

  const role = values.role.trim();
  const trial = isTrialQuota(quota);
  const companyName = values.company && companyLabel(values.company, values.companyName);
  const whoMissing = !values.company || role.length < 2;
  const exhausted = quota ? quotaState(quota, values.durationMinutes).kind === 'exhausted' : false;
  const canStart = Boolean(values.company) && role.length >= 2 && consent && quota !== undefined && !exhausted;

  // What the call sends: the explicit choice, else the CV shown in the context line.
  const resolvedCv = resolveCv(context, values.applicationId, values.cv);
  const cvChoice: CvChoice | undefined =
    values.cv ?? (context ? (resolvedCv ? { kind: resolvedCv.kind, id: resolvedCv.id } : { kind: 'none' }) : undefined);

  const chooseApplication = (applicationId: string | null) => {
    setWhoOpen(true);
    const application = context?.applications.find((item) => item.id === applicationId);
    setValues((current) => ({ ...current, applicationId, ...(application && applicationPrefill(application)) }));
    setTouched((current) => ({
      ...current,
      applicationId: true,
      ...(application && { company: true, companyName: true, role: true }),
    }));
  };

  const start = () => {
    if (!canStart || !values.company) return;
    const typedName = values.company === 'general' ? values.companyName.trim() : '';
    onStart({
      company: values.company,
      ...(typedName && { companyName: typedName.slice(0, VOICE_COMPANY_NAME_MAX_CHARS) }),
      role: role.slice(0, VOICE_ROLE_MAX_CHARS),
      ...(values.seniority && { seniority: values.seniority }),
      interviewType: values.interviewType,
      durationMinutes: values.durationMinutes,
      language: values.language,
      ...(values.applicationId && { jobApplicationId: values.applicationId }),
      ...(cvChoice && { cv: cvChoice }),
      liveFeedback: values.liveFeedback,
    });
  };

  return (
    <form noValidate action={start}>
      <section className="space-y-5 rounded-lg border border-border bg-card p-4 md:space-y-6 md:p-6">
        <SetupRow
          open={whoOpen || whoMissing}
          onOpenChange={setWhoOpen}
          incomplete={whoMissing}
          changeLabel={tSetup('changeWho')}
          summary={
            values.company && (
              <>
                <h2 className="font-display text-lg font-bold text-foreground">{role}</h2>
                {companyName && <p className="text-foreground">{companyName}</p>}
                {context && <ContextLine context={context} applicationId={values.applicationId} cv={values.cv} />}
              </>
            )
          }
        >
          {context && (
            <InterviewContextPicker
              context={context}
              applicationId={values.applicationId}
              cv={values.cv}
              onApplicationChange={chooseApplication}
              onCvChange={(cv) => updateWho('cv', cv)}
            />
          )}
          <WhoFields values={values} update={updateWho} />
        </SetupRow>

        <SetupRow
          open={howOpen}
          onOpenChange={setHowOpen}
          changeLabel={tSetup('changeHow')}
          summary={<HowSummary values={values} trial={trial} />}
        >
          <HowFields values={values} update={update} trial={trial} />
        </SetupRow>

        {exhausted ? (
          <OutOfMinutes trial={trial} />
        ) : (
          <>
            {quota && <QuotaLine quota={quota} durationMinutes={values.durationMinutes} />}
            <StartSection
              consent={consent}
              onConsentChange={setConsent}
              missing={!values.company ? 'company' : role.length < 2 ? 'role' : null}
              canStart={canStart}
            />
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{tSetup('prepHint')}</p>
              <MicCheck />
            </div>
          </>
        )}
      </section>

      {!exhausted && (
        <StickyBottomBar>
          <Button type="submit" size="lg" disabled={!canStart} className="w-full gap-2">
            <Mic className="size-4" />
            {tSetup('start')}
          </Button>
        </StickyBottomBar>
      )}
    </form>
  );
}
