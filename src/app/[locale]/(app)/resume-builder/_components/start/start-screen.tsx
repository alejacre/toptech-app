'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Upload } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ErrorAlert } from '@/components/shared/error-alert';
import { FileUploadZone } from '@/components/shared/file-upload-zone';
import { MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';
import { acceptAttribute, checkFile, CV_FILE_RULE, MATERIAL_FILE_RULE, maxMb } from '@/lib/utils/upload-rules';
import { getIntlLocale } from '@/lib/utils/locale';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { useCurrentLocationRedirect } from '@/components/auth/use-current-location-redirect';
import { cn } from '@/lib/utils';
import { RESUME_EXTRACTS_PER_DAY } from '@/lib/constants/plan-limits';
import type { Id } from '../../../../../../../convex/_generated/dataModel';
import {
  RESUME_CAREER_LEVELS,
  RESUME_DOCUMENT_LIMITS as L,
  type ResumeCareerLevel,
} from '../../../../../../../convex/lib/resumeDocumentValidators';
import type { ExtractSettings, ExtractSource } from '../../_hooks/use-resume-extract';

export interface StartSettings {
  targetRole: string;
  careerLevel: ResumeCareerLevel;
}

const SETTINGS_KEY = 'resumeBuilder.start';

/** Kept for the tab so a guest who signs up comes back to the same choices. */
function readStartSettings(): StartSettings {
  const fallback: StartSettings = { targetRole: '', careerLevel: 'experienced' };
  if (typeof window === 'undefined') return fallback;
  try {
    const parsed = JSON.parse(sessionStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<StartSettings> | null;
    return {
      targetRole: typeof parsed?.targetRole === 'string' ? parsed.targetRole.slice(0, L.targetRole) : '',
      careerLevel: RESUME_CAREER_LEVELS.includes(parsed?.careerLevel as ResumeCareerLevel)
        ? (parsed?.careerLevel as ResumeCareerLevel)
        : 'experienced',
    };
  } catch {
    return fallback;
  }
}

interface RecentRoast {
  id: Id<'cvRoasts'>;
  title?: string | null;
  verdict: string;
  createdAt: number;
}

interface StartScreenProps {
  isAuthenticated: boolean;
  recentRoasts: RecentRoast[] | undefined;
  /** null = unlimited, undefined = loading. */
  assistsRemaining: number | null | undefined;
  defaultRoastId?: Id<'cvRoasts'> | null;
  extracting: boolean;
  error: string | null;
  onDismissError: () => void;
  /** `extraFiles`: more of the person's documents, read with the CV and kept in "Mi material". */
  onExtract: (
    source: ExtractSource,
    title: string,
    settings: ExtractSettings,
    extraFiles: File[],
    keepAsMaterial: boolean,
  ) => void;
  /** Guided interview from zero (a local draft for a guest, a new document otherwise). */
  onScratch: (settings: StartSettings) => void;
  /** An empty document straight into the editor. */
  onBlank: (settings: StartSettings) => void;
  creating: boolean;
}

/**
 * Two questions, then the right path: what job the CV aims at and where the
 * person stands, then "improve the CV I have" or "start from zero".
 */
export function StartScreen({
  isAuthenticated,
  recentRoasts,
  assistsRemaining,
  defaultRoastId,
  extracting,
  error,
  onDismissError,
  onExtract,
  onScratch,
  onBlank,
  creating,
}: StartScreenProps) {
  const t = useTranslations('tools.resumeBuilder.start');
  const tLevels = useTranslations('tools.resumeBuilder.levels');
  const tValidation = useTranslations('errors.validation');
  const locale = useLocale();
  const redirect = useCurrentLocationRedirect();
  const roleId = useId();
  const pasteId = useId();
  const pasteHintId = useId();
  const [settings, setSettingsState] = useState<StartSettings>(readStartSettings);
  const [source, setSource] = useState<'upload' | 'paste' | 'roast'>(defaultRoastId ? 'roast' : 'upload');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [keepAsMaterial, setKeepAsMaterial] = useState(true);
  const extraId = useId();
  const [roastId, setRoastId] = useState<Id<'cvRoasts'> | null>(defaultRoastId ?? null);
  const dateFormat = new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' });
  const busy = extracting || creating;

  const setSettings = (next: StartSettings) => {
    setSettingsState(next);
    sessionStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  };
  const extractSettings: ExtractSettings = {
    targetRole: settings.targetRole.trim() || undefined,
    careerLevel: settings.careerLevel,
  };
  const title = settings.targetRole.trim() ? t('defaultTitle', { role: settings.targetRole.trim() }) : '';

  const extract = () => {
    if (error) onDismissError();
    if (source === 'upload' && file)
      onExtract({ kind: 'file', file }, title, extractSettings, extraFiles, keepAsMaterial);
    if (source === 'paste' && pasted.trim())
      onExtract({ kind: 'text', text: pasted }, title, extractSettings, [], false);
    if (source === 'roast' && roastId) onExtract({ kind: 'roast', roastId }, title, extractSettings, [], false);
  };
  const pastedLength = pasted.trim().length;
  const canExtract =
    !busy &&
    ((source === 'upload' && !!file) ||
      (source === 'paste' && pastedLength >= MIN_CV_TEXT_LENGTH) ||
      (source === 'roast' && !!roastId));

  return (
    <div className="space-y-8">
      <section className="space-y-6 rounded-lg border border-border bg-card p-4 md:p-6">
        <div className="space-y-2">
          <label htmlFor={roleId} className="font-display text-lg font-bold text-foreground">
            {t('roleLabel')}
          </label>
          <Input
            id={roleId}
            value={settings.targetRole}
            maxLength={L.targetRole}
            placeholder={t('rolePlaceholder')}
            onChange={(e) => setSettings({ ...settings, targetRole: e.target.value })}
          />
        </div>
        <fieldset>
          <legend className="mb-2 font-display text-lg font-bold text-foreground">{t('levelTitle')}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {RESUME_CAREER_LEVELS.map((level) => (
              <label
                key={level}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center rounded-lg border p-3 text-base text-foreground transition-colors md:text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                  settings.careerLevel === level
                    ? 'border-accent bg-accent/10'
                    : 'border-border bg-background hover:border-accent/50',
                )}
              >
                <input
                  type="radio"
                  name="career-level"
                  className="sr-only"
                  checked={settings.careerLevel === level}
                  onChange={() => setSettings({ ...settings, careerLevel: level })}
                />
                {tLevels(`${level}.label`)}
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section aria-labelledby="origin-title" className="space-y-3">
        <h2 id="origin-title" className="font-display text-lg font-bold text-foreground">
          {t('originTitle')}
        </h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Improve an existing CV: needs the AI to read it, so an account. */}
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5">
            <h3 className="font-bold text-foreground">{t('existing.title')}</h3>
            <p className="text-base md:text-sm text-muted-foreground">{t('existing.body')}</p>

            {!isAuthenticated ? (
              <div className="mt-auto space-y-3">
                <p className="text-base md:text-sm text-foreground">{t('existing.signin')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link href={getAuthNavigationHref('/auth/signup', { redirect })}>{t('signup')}</Link>
                  </Button>
                  <Button asChild size="sm" variant="ghost">
                    <Link href={getAuthNavigationHref('/auth/login', { redirect })}>{t('login')}</Link>
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div role="tablist" aria-label={t('existing.title')} className="flex flex-wrap gap-1">
                  {(['upload', 'paste', 'roast'] as const).map((id) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={source === id}
                      onClick={() => setSource(id)}
                      className={cn(
                        'min-h-9 rounded-lg border px-3 py-1 text-sm transition-colors max-md:min-h-9',
                        source === id
                          ? 'border-accent bg-accent/10 text-foreground'
                          : 'border-border text-muted-foreground hover:border-accent/50',
                      )}
                    >
                      {t(`existing.${id}Tab`)}
                    </button>
                  ))}
                </div>

                {source === 'upload' && (
                  <div>
                    <FileUploadZone
                      inputId="resume-upload"
                      file={file}
                      accept={acceptAttribute(CV_FILE_RULE)}
                      label={t('existing.uploadLabel')}
                      hint={t('existing.uploadHint', { maxMb: maxMb(CV_FILE_RULE) })}
                      onFileSelect={(selected) => {
                        const check = checkFile(selected, CV_FILE_RULE);
                        if (!check.valid) {
                          setFileError(
                            tValidation(check.reason === 'type' ? 'cvFileType' : 'cvFileTooLarge', {
                              maxMb: maxMb(CV_FILE_RULE),
                            }),
                          );
                          return;
                        }
                        setFileError(null);
                        setFile(selected);
                      }}
                      onFileClear={() => setFile(null)}
                    />
                    {fileError && <ErrorAlert message={fileError} className="mt-2" />}
                    <div className="mt-3 space-y-1.5">
                      <p className="text-base text-foreground md:text-sm">{t('existing.extraLabel')}</p>
                      <label
                        htmlFor={extraId}
                        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-4 text-sm text-foreground transition-colors focus-within:ring-2 focus-within:ring-ring hover:border-accent/50"
                      >
                        <Upload className="size-4 text-muted-foreground" aria-hidden />
                        {t('existing.extraButton')}
                        <input
                          id={extraId}
                          type="file"
                          multiple
                          accept={acceptAttribute(MATERIAL_FILE_RULE)}
                          className="sr-only"
                          onChange={(event) => setExtraFiles(Array.from(event.target.files ?? []).slice(0, 6))}
                        />
                      </label>
                      {extraFiles.length > 0 && (
                        <ul className="text-xs text-muted-foreground">
                          {extraFiles.map((f) => (
                            <li key={`${f.name}-${f.size}`} className="truncate">
                              {f.name}
                            </li>
                          ))}
                        </ul>
                      )}
                      {extraFiles.length > 0 && (
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <input
                            type="checkbox"
                            className="accent-accent"
                            checked={keepAsMaterial}
                            onChange={(event) => setKeepAsMaterial(event.target.checked)}
                          />
                          {t('existing.keepAsMaterial')}
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {source === 'paste' && (
                  <div className="space-y-1">
                    <label htmlFor={pasteId} className="text-base md:text-sm text-foreground">
                      {t('existing.pasteLabel')}
                    </label>
                    <Textarea
                      id={pasteId}
                      rows={6}
                      value={pasted}
                      maxLength={50000}
                      aria-describedby={pasteHintId}
                      onChange={(e) => setPasted(e.target.value)}
                    />
                    {/* Says why the button stays disabled until the text is long enough to read. */}
                    <p id={pasteHintId} className="text-sm md:text-xs text-muted-foreground">
                      {pastedLength < MIN_CV_TEXT_LENGTH
                        ? t('existing.pasteMin', { min: MIN_CV_TEXT_LENGTH, count: pastedLength })
                        : t('existing.pasteReady', { count: pastedLength })}
                    </p>
                  </div>
                )}

                {source === 'roast' &&
                  (recentRoasts === undefined ? (
                    <div className="h-16 animate-pulse rounded-lg bg-muted" aria-hidden />
                  ) : recentRoasts.length === 0 ? (
                    <p className="text-base md:text-sm text-muted-foreground">
                      {t('existing.roastEmpty')}{' '}
                      <Link href="/cv-roast" className="text-accent-link underline-offset-2 hover:underline">
                        CV Roast
                      </Link>
                    </p>
                  ) : (
                    <fieldset className="space-y-2">
                      <legend className="sr-only">{t('existing.roastPick')}</legend>
                      {recentRoasts.map((roast) => (
                        <label
                          key={roast.id}
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                            roastId === roast.id
                              ? 'border-accent bg-accent/10'
                              : 'border-border bg-background hover:border-accent/50',
                          )}
                        >
                          <input
                            type="radio"
                            name="roast"
                            className="mt-1 accent-accent"
                            checked={roastId === roast.id}
                            onChange={() => setRoastId(roast.id)}
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-sm text-foreground">
                              {roast.title || dateFormat.format(roast.createdAt)}
                            </span>
                            <span className="block text-xs text-muted-foreground">{roast.verdict}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  ))}

                <div className="mt-auto space-y-1">
                  <Button type="button" size="lg" className="w-full" disabled={!canExtract} onClick={extract}>
                    {t('existing.cta')}
                  </Button>
                  {assistsRemaining !== undefined && (
                    <div className="text-center text-xs text-muted-foreground" aria-live="polite">
                      {/* Reading a CV is free: only the daily cap applies (aiJobs.create). */}
                      <p>{t('existing.costNote', { perDay: RESUME_EXTRACTS_PER_DAY })}</p>
                      <p>
                        {assistsRemaining === null
                          ? t('assistsUnlimited')
                          : t('assistsRemaining', { count: assistsRemaining })}
                      </p>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* From zero: free for everyone; the AI step asks a guest for an account. */}
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5">
            <h3 className="font-bold text-foreground">{t('scratch.title')}</h3>
            <p className="text-base md:text-sm text-muted-foreground">{t('scratch.body')}</p>
            <p className="text-base text-muted-foreground md:text-sm">
              {isAuthenticated ? t('scratch.saved') : t('scratch.savedGuest')}
            </p>
            <div className="mt-auto space-y-2">
              <Button
                type="button"
                variant={isAuthenticated ? 'outline' : 'default'}
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => onScratch(settings)}
              >
                {t('scratch.cta')}
              </Button>
              {isAuthenticated && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  disabled={busy}
                  onClick={() => onBlank(settings)}
                >
                  {t('scratch.blank')}
                </Button>
              )}
            </div>
          </div>
        </div>
        {error && <ErrorAlert message={error} />}
      </section>
    </div>
  );
}
