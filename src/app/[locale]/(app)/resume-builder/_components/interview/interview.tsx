'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  RESUME_DOCUMENT_LIMITS as L,
  type ResumeCareerLevel,
  type ResumeDocumentContent,
  type ResumeExperience,
  type ResumeTemplate,
} from '../../../../../../../convex/lib/resumeDocumentValidators';
import { notesToBullets } from '@/lib/resume/interview-notes';
import { filledLeafPaths } from '@/lib/resume/edited-paths';
import { skillSuggestions } from '@/lib/resume/skill-suggestions';
import { CvPreview } from '../cv-preview';
import { StepProgressBar } from '@/components/shared/progress-bar';
import { useFullScreenView } from '@/components/shared/floating-slots';

export type InterviewStep = 'contact' | 'experience' | 'projects' | 'education' | 'skills' | 'summary';

export function interviewSteps(level: ResumeCareerLevel | undefined): InterviewStep[] {
  return level === 'student'
    ? ['contact', 'education', 'projects', 'experience', 'skills', 'summary']
    : ['contact', 'experience', 'education', 'skills', 'summary'];
}

/** What the AI buttons do here: run an assist, or (for a guest) ask for an account first. */
type InterviewAi = { mode: 'ready'; disabled: boolean } | { mode: 'signin'; signupHref: string; loginHref: string };

interface InterviewProps {
  content: ResumeDocumentContent;
  careerLevel: ResumeCareerLevel | undefined;
  targetRole?: string;
  documentLocale: string;
  template?: ResumeTemplate;
  /** Write one section; `path` is what the person typed (marked as their own text). */
  onSection: <K extends keyof ResumeDocumentContent>(
    key: K,
    value: ResumeDocumentContent[K],
    path: string | string[],
  ) => void;
  /** Remove item `index` of a list; the person's edit marks move with the items after it. */
  onRemove: <K extends 'experiences' | 'skills' | 'languages'>(
    key: K,
    value: ResumeDocumentContent[K],
    index: number,
  ) => void;
  ai: InterviewAi;
  /** Rewrite the notes of one role (`bullets`, one per line) as achievements. */
  onConvert: (experienceIndex: number, bulletsText: string) => void;
  onDraftSummary: () => void;
  step: InterviewStep;
  onStepChange: (step: InterviewStep) => void;
  onFinish: () => void;
  onExit: () => void;
}

/**
 * "From zero": one question at a time in plain words, the CV filling in beside
 * it. The person tells; the AI only rewords their own words into achievements,
 * so nothing it writes can be a fact they did not give.
 */
export function Interview(props: InterviewProps) {
  const { content, careerLevel, documentLocale, template, step, onStepChange, onFinish, onExit } = props;
  const t = useTranslations('tools.resumeBuilder.interview');
  // The guided editor uses the whole phone screen: no tab bar while it is open.
  useFullScreenView();
  const steps = interviewSteps(careerLevel);
  const index = Math.max(0, steps.indexOf(step));
  const last = index === steps.length - 1;
  const [showPreview, setShowPreview] = useState(false);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <StepProgressBar steps={steps.map((id) => ({ id, title: t(`steps.${id}`) }))} currentStep={index} />
        <div className="flex flex-wrap items-center justify-end gap-4 text-sm">
          <button
            type="button"
            className="min-h-11 text-accent-link underline-offset-2 hover:underline lg:hidden"
            aria-expanded={showPreview}
            onClick={() => setShowPreview((open) => !open)}
          >
            {showPreview ? t('hidePreview') : t('showPreview')}
          </button>
          <button
            type="button"
            className="min-h-11 text-accent-link underline-offset-2 hover:underline"
            onClick={onFinish}
          >
            {t('skipToEditor')}
          </button>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <div className="min-w-0 space-y-6">
          {steps[index] === 'contact' && <ContactStep {...props} />}
          {steps[index] === 'experience' && <ExperienceStep {...props} />}
          {steps[index] === 'projects' && <ProjectsStep {...props} />}
          {steps[index] === 'education' && <EducationStep {...props} />}
          {steps[index] === 'skills' && <SkillsStep {...props} />}
          {steps[index] === 'summary' && <SummaryStep {...props} />}

          <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="ghost"
              onClick={() => (index === 0 ? onExit() : onStepChange(steps[index - 1]))}
            >
              <ArrowLeft className="size-4" />
              {t('back')}
            </Button>
            <Button type="button" onClick={() => (last ? onFinish() : onStepChange(steps[index + 1]))}>
              {last ? t('finish') : t('next')}
              <ArrowRight className="size-4" />
            </Button>
          </div>
        </div>

        <aside
          aria-label={t('livePreview')}
          className={cn(
            'min-w-0 max-lg:order-first lg:sticky lg:top-24 lg:block lg:self-start',
            showPreview ? 'block' : 'hidden',
          )}
        >
          <CvPreview
            content={content}
            documentLocale={documentLocale}
            careerLevel={careerLevel}
            template={template}
            showHints
          />
        </aside>
      </div>
    </div>
  );
}

function StepTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="space-y-1">
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">{title}</h1>
      {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  hint,
  type,
  multiline,
  rows = 3,
  maxLength = L.headerField,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  type?: string;
  multiline?: boolean;
  rows?: number;
  maxLength?: number;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn('space-y-1', className)}>
      <label htmlFor={id} className="text-sm font-bold text-foreground">
        {label}
      </label>
      {multiline ? (
        <Textarea
          id={id}
          rows={rows}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Input
          id={id}
          type={type}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** The AI button of a step, or the "create a free account" prompt for a guest. */
function AiAction({
  ai,
  label,
  onClick,
  disabled,
}: {
  ai: InterviewAi;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations('tools.resumeBuilder.interview');
  if (ai.mode === 'signin') {
    return (
      <div className="space-y-2 rounded-lg bg-muted p-3">
        <p className="text-sm text-foreground">{t('signinForAi')}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={ai.signupHref}>{t('signup')}</Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={ai.loginHref}>{t('login')}</Link>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Button type="button" variant="outline" disabled={ai.disabled || disabled} onClick={onClick}>
      {label}
    </Button>
  );
}

function ContactStep({ content, targetRole, onSection }: InterviewProps) {
  const t = useTranslations('tools.resumeBuilder.interview.contact');
  const h = content.header;
  const set = (field: keyof typeof h) => (value: string) =>
    onSection('header', { ...h, [field]: value || undefined }, `header.${field}`);
  return (
    <>
      <StepTitle title={t('title')} subtitle={t('subtitle')} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('name')} value={h.name ?? ''} onChange={set('name')} className="sm:col-span-2" />
        <Field
          label={t('headline')}
          value={h.headline ?? ''}
          onChange={set('headline')}
          placeholder={targetRole || t('headlinePlaceholder')}
          className="sm:col-span-2"
        />
        <Field label={t('email')} type="email" value={h.email ?? ''} onChange={set('email')} />
        <Field label={t('phone')} type="tel" value={h.phone ?? ''} onChange={set('phone')} />
        <Field label={t('location')} value={h.location ?? ''} onChange={set('location')} />
        <Field
          label={t('linkedin')}
          value={h.linkedin ?? ''}
          onChange={set('linkedin')}
          placeholder="linkedin.com/in/…"
        />
      </div>
      <p className="text-sm text-muted-foreground">{t('noPersonalData')}</p>
    </>
  );
}

const EMPTY_FORM = {
  role: '',
  company: '',
  startDate: '',
  endDate: '',
  current: false,
  doing: '',
  proud: '',
  metric: '',
};

function ExperienceStep({ content, careerLevel, onSection, onRemove, ai, onConvert }: InterviewProps) {
  const t = useTranslations('tools.resumeBuilder.interview.experience');
  const experiences = content.experiences;
  const student = careerLevel === 'student';
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState<number | null>(null);
  const [open, setOpen] = useState(experiences.length === 0);
  const set = (field: keyof typeof EMPTY_FORM) => (value: string) => setForm({ ...form, [field]: value });
  const hasNotes = form.doing.trim().length > 0 || form.proud.trim().length > 0;

  const save = (withAi: boolean) => {
    const previous = editing === null ? undefined : experiences[editing];
    const notes = notesToBullets(form);
    const exp: ResumeExperience = {
      ...previous,
      role: form.role.trim(),
      company: form.company.trim(),
      startDate: form.startDate.trim() || undefined,
      endDate: form.current ? undefined : form.endDate.trim() || undefined,
      // Editing keeps the bullets already there unless new notes were written.
      bullets: notes.length > 0 ? notes : (previous?.bullets ?? []),
    };
    const position = editing ?? experiences.length;
    const next = editing === null ? [...experiences, exp] : experiences.map((e, i) => (i === editing ? exp : e));
    // Mark the fields, not the whole role: accepting the AI's achievements then clears just those.
    onSection('experiences', next, filledLeafPaths(exp, `experiences.${position}`));
    if (withAi && exp.bullets.length > 0) onConvert(position, exp.bullets.join('\n'));
    setForm(EMPTY_FORM);
    setEditing(null);
    setOpen(false);
  };

  return (
    <>
      <StepTitle title={t(student ? 'titleStudent' : 'title')} subtitle={t(student ? 'subtitleStudent' : 'subtitle')} />

      {experiences.length > 0 && (
        <ul className="space-y-2">
          {experiences.map((exp, i) => (
            <li
              key={i}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm"
            >
              <span className="flex min-w-0 flex-wrap gap-x-3">
                <span className="font-bold text-foreground">{exp.role}</span>
                {exp.company && <span className="text-muted-foreground">{exp.company}</span>}
              </span>
              <span className="flex shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('edit', { role: exp.role })}
                  onClick={() => {
                    setForm({
                      ...EMPTY_FORM,
                      role: exp.role,
                      company: exp.company,
                      startDate: exp.startDate ?? '',
                      endDate: exp.endDate ?? '',
                      current: !exp.endDate,
                    });
                    setEditing(i);
                    setOpen(true);
                  }}
                >
                  <Pencil className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('remove', { role: exp.role })}
                  onClick={() =>
                    onRemove(
                      'experiences',
                      experiences.filter((_, j) => j !== i),
                      i,
                    )
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <div className="space-y-4 rounded-lg border border-border bg-card p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('role')} value={form.role} onChange={set('role')} placeholder={t('rolePlaceholder')} />
            <Field label={t('company')} value={form.company} onChange={set('company')} />
            <Field
              label={t('start')}
              value={form.startDate}
              onChange={set('startDate')}
              placeholder={t('datePlaceholder')}
              maxLength={40}
            />
            <div className="space-y-1">
              <Field
                label={t('end')}
                value={form.current ? '' : form.endDate}
                onChange={set('endDate')}
                placeholder={form.current ? t('current') : t('datePlaceholder')}
                maxLength={40}
              />
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={form.current}
                  onChange={(e) => setForm({ ...form, current: e.target.checked })}
                />
                {t('currentCheckbox')}
              </label>
            </div>
          </div>
          <Field
            label={t('doing')}
            multiline
            value={form.doing}
            onChange={set('doing')}
            placeholder={t('doingPlaceholder')}
            maxLength={L.bullet * 3}
          />
          <Field
            label={t('proud')}
            multiline
            rows={2}
            value={form.proud}
            onChange={set('proud')}
            placeholder={t('proudPlaceholder')}
            maxLength={L.bullet}
          />
          <Field
            label={t('metric')}
            value={form.metric}
            onChange={set('metric')}
            placeholder={t('metricPlaceholder')}
          />

          <div className="flex flex-wrap items-center gap-2">
            <AiAction
              ai={ai}
              label={t('saveWithAi')}
              disabled={!form.role.trim() || !hasNotes}
              onClick={() => save(true)}
            />
            <Button type="button" variant="outline" disabled={!form.role.trim()} onClick={() => save(false)}>
              {t('saveWithoutAi')}
            </Button>
            {experiences.length > 0 && (
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                {t('cancel')}
              </Button>
            )}
          </div>
          {ai.mode === 'ready' && <p className="text-xs text-muted-foreground">{t('aiNote')}</p>}
        </div>
      ) : (
        <Button type="button" variant="outline" className="gap-1.5" onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          {experiences.length > 0 ? t('addAnother') : t('addFirst')}
        </Button>
      )}
    </>
  );
}

function ProjectsStep({ content, onSection }: InterviewProps) {
  const t = useTranslations('tools.resumeBuilder.interview.projects');
  const [text, setText] = useState('');
  const sections = content.customSections;
  const projectIndex = sections.findIndex((s) => s.title === t('sectionTitle'));
  const items = projectIndex >= 0 ? sections[projectIndex].items : [];
  const write = (next: string[]) => {
    const section = { title: t('sectionTitle'), items: next };
    const updated =
      projectIndex >= 0
        ? sections.map((s, i) => (i === projectIndex ? section : s))
        : next.length
          ? [...sections, section]
          : sections;
    onSection('customSections', updated, `customSections.${projectIndex >= 0 ? projectIndex : sections.length}`);
  };
  return (
    <>
      <StepTitle title={t('title')} subtitle={t('subtitle')} />
      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              <Textarea
                rows={2}
                value={item}
                maxLength={L.bullet}
                aria-label={t('itemLabel', { n: i + 1 })}
                onChange={(e) => write(items.map((x, j) => (j === i ? e.target.value : x)))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('remove')}
                onClick={() => write(items.filter((_, j) => j !== i))}
              >
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Field
        label={t('add')}
        multiline
        rows={2}
        value={text}
        onChange={setText}
        placeholder={t('placeholder')}
        maxLength={L.bullet}
      />
      <Button
        type="button"
        variant="outline"
        className="gap-1.5"
        disabled={text.trim().length < 8 || items.length >= L.customItems}
        onClick={() => {
          write([...items, text.trim()]);
          setText('');
        }}
      >
        <Plus className="size-4" />
        {t('addButton')}
      </Button>
    </>
  );
}

function EducationStep({ content, onSection }: InterviewProps) {
  const t = useTranslations('tools.resumeBuilder.interview.education');
  const list = content.education.length > 0 ? content.education : [{ degree: '', school: '' }];
  const set = (i: number, field: 'degree' | 'school' | 'startDate' | 'endDate', value: string) =>
    onSection(
      'education',
      list.map((edu, j) =>
        j === i ? { ...edu, [field]: field === 'degree' || field === 'school' ? value : value || undefined } : edu,
      ),
      `education.${i}.${field}`,
    );
  return (
    <>
      <StepTitle title={t('title')} subtitle={t('subtitle')} />
      {list.map((edu, i) => (
        <div key={i} className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <Field
            label={t('degree')}
            value={edu.degree}
            onChange={(v) => set(i, 'degree', v)}
            placeholder={t('degreePlaceholder')}
            className="sm:col-span-2"
          />
          <Field
            label={t('school')}
            value={edu.school}
            onChange={(v) => set(i, 'school', v)}
            className="sm:col-span-2"
          />
          <Field
            label={t('start')}
            value={edu.startDate ?? ''}
            onChange={(v) => set(i, 'startDate', v)}
            maxLength={40}
          />
          <Field
            label={t('end')}
            value={edu.endDate ?? ''}
            onChange={(v) => set(i, 'endDate', v)}
            placeholder={t('endPlaceholder')}
            maxLength={40}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        className="gap-1.5"
        disabled={list.length >= L.education}
        onClick={() => onSection('education', [...list, { degree: '', school: '' }], `education.${list.length}`)}
      >
        <Plus className="size-4" />
        {t('addAnother')}
      </Button>
    </>
  );
}

const LANGUAGE_LEVELS = ['native', 'C2', 'C1', 'B2', 'B1', 'A2'] as const;

function SkillsStep({ content, targetRole, onSection, onRemove }: InterviewProps) {
  const t = useTranslations('tools.resumeBuilder.interview.skills');
  const [custom, setCustom] = useState('');
  const [language, setLanguage] = useState('');
  const [level, setLevel] = useState<(typeof LANGUAGE_LEVELS)[number]>('B2');
  const customId = useId();
  const languageId = useId();
  const levelId = useId();
  const suggestions = [...new Set([...skillSuggestions(targetRole), ...content.skills])];
  const toggle = (skill: string) => {
    const index = content.skills.indexOf(skill);
    if (index >= 0)
      return onRemove(
        'skills',
        content.skills.filter((_, i) => i !== index),
        index,
      );
    if (content.skills.length >= L.skills) return;
    onSection('skills', [...content.skills, skill], `skills.${content.skills.length}`);
  };
  return (
    <>
      <StepTitle title={t('title')} subtitle={targetRole ? t('subtitleRole', { role: targetRole }) : t('subtitle')} />
      <ul className="flex flex-wrap gap-1.5">
        {suggestions.map((skill) => {
          const active = content.skills.includes(skill);
          return (
            <li key={skill}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => toggle(skill)}
                className={cn(
                  'flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors max-md:min-h-9',
                  active
                    ? 'border-accent bg-accent/15 text-foreground'
                    : 'border-border text-muted-foreground hover:border-accent/50',
                )}
              >
                {skill}
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const value = custom.trim();
          if (value && !content.skills.includes(value)) toggle(value);
          setCustom('');
        }}
      >
        <label htmlFor={customId} className="sr-only">
          {t('customLabel')}
        </label>
        <Input
          id={customId}
          value={custom}
          maxLength={L.listItem}
          placeholder={t('customPlaceholder')}
          onChange={(e) => setCustom(e.target.value)}
        />
        <Button type="submit" variant="outline">
          {t('add')}
        </Button>
      </form>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-sm font-bold text-foreground">{t('languages')}</p>
        {content.languages.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {content.languages.map((item, i) => (
              <li key={`${item}-${i}`}>
                <button
                  type="button"
                  aria-label={t('removeLanguage', { language: item })}
                  onClick={() =>
                    onRemove(
                      'languages',
                      content.languages.filter((_, j) => j !== i),
                      i,
                    )
                  }
                  className="flex items-center gap-1 rounded-full border border-accent bg-accent/15 px-2.5 py-1 text-xs text-foreground max-md:min-h-9"
                >
                  {item}
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = language.trim();
            if (!name || content.languages.length >= L.languages) return;
            const entry = `${name} (${level === 'native' ? t('native') : level})`;
            onSection('languages', [...content.languages, entry], `languages.${content.languages.length}`);
            setLanguage('');
          }}
        >
          <label htmlFor={languageId} className="sr-only">
            {t('languageLabel')}
          </label>
          <Input
            id={languageId}
            value={language}
            maxLength={60}
            placeholder={t('languagePlaceholder')}
            onChange={(e) => setLanguage(e.target.value)}
            className="min-w-0 flex-1"
          />
          <label htmlFor={levelId} className="sr-only">
            {t('levelLabel')}
          </label>
          <select
            id={levelId}
            value={level}
            onChange={(e) => setLevel(e.target.value as (typeof LANGUAGE_LEVELS)[number])}
            className="min-h-9 rounded-lg border border-border bg-background px-2 text-sm max-md:min-h-11"
          >
            {LANGUAGE_LEVELS.map((option) => (
              <option key={option} value={option}>
                {option === 'native' ? t('native') : option}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline">
            {t('add')}
          </Button>
        </form>
      </div>
    </>
  );
}

function SummaryStep({ content, onSection, ai, onDraftSummary }: InterviewProps) {
  const t = useTranslations('tools.resumeBuilder.interview.summary');
  return (
    <>
      <StepTitle title={t('title')} subtitle={t('subtitle')} />
      <AiAction ai={ai} label={content.summary.trim() ? t('redraft') : t('draft')} onClick={onDraftSummary} />
      <Field
        label={t('label')}
        multiline
        rows={5}
        maxLength={L.summary}
        value={content.summary}
        onChange={(value) => onSection('summary', value, 'summary')}
        placeholder={t('placeholder')}
        hint={t('hint', { count: content.summary.length })}
      />
    </>
  );
}
