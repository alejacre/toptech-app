'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { getDiagnosticCopy } from '@/lib/career-diagnostic/copy';
import { CAREER_DIAGNOSTIC_LIMITS } from '@/lib/career-diagnostic/fields';
import {
  LONG_FORM,
  ctaRouting,
  scoreDiagnostic,
  visibleScreens,
  type DiagnosticResult,
  type DiagnosticAnswer,
  type LongQuestion,
  type LongScreen,
} from '@/lib/career-diagnostic/engine';
import { currentDiagnosticOrigin, reportDiagnosticStep } from '@/lib/career-diagnostic/funnel-beacon';
import type { DiagnosticOrigin } from '@/lib/career-diagnostic/origin';
import { DiagnosticCapture } from './diagnostic-capture';
import { DiagnosticIntro } from './diagnostic-intro';
import { DiagnosticOption, DiagnosticProgress } from './diagnostic-parts';
import { DiagnosticResultView } from './diagnostic-result';

type Step =
  | { kind: 'intro' }
  | { kind: 'screen'; id: string }
  | { kind: 'result'; result: DiagnosticResult; origin: DiagnosticOrigin };

type Picks = Record<string, string[]>;

const FORM = LONG_FORM;

/** A screen auto-advances on the click when it asks one single-choice question. */
function isOneClick(screen: LongScreen): boolean {
  return screen.questions.length === 1 && (screen.questions[0].max ?? 1) === 1;
}

/** The picks the visible screens ask for, as answer rows in option order. */
function toAnswers(picks: Picks): DiagnosticAnswer[] {
  return visibleScreens(FORM, picks.stage?.[0]).flatMap((screen) =>
    screen.questions.flatMap((question) =>
      question.options
        .filter((option) => picks[question.id]?.includes(option))
        .map((optionId) => ({ questionId: question.id, optionId })),
    ),
  );
}

/** Toggle one option of a multi-select question, honouring its cap and exclusive option. */
function toggle(question: LongQuestion, current: readonly string[], option: string): string[] {
  if (current.includes(option)) return current.filter((picked) => picked !== option);
  if (option === question.exclusive) return [option];
  const rest = current.filter((picked) => picked !== question.exclusive);
  return rest.length < (question.max ?? 1) ? [...rest, option] : rest;
}

/**
 * The long career diagnostic for the newsletter: twelve screens
 * (P4-P6 only for people already searching), then the result right
 * away (scored in the browser with the server's engine) with the optional
 * email card, the second brake and the CTA routed by lead temperature.
 */
export function LongCareerDiagnostic() {
  const locale = useLocale();
  const copy = getDiagnosticCopy(locale);
  const long = copy.long;
  const { captureEvent } = usePostHogCapture();

  const [step, setStep] = useState<Step>({ kind: 'intro' });
  const [scoreFailed, setScoreFailed] = useState(false);
  const [picks, setPicks] = useState<Picks>({});
  const [freeText, setFreeText] = useState('');

  function go(position: number, nextPicks: Picks): void {
    const screens = visibleScreens(FORM, nextPicks.stage?.[0]);
    if (position < 0) setStep({ kind: 'intro' });
    else if (position >= screens.length) {
      const result = scoreDiagnostic(FORM, toAnswers(nextPicks));
      // The UI only lets complete, valid answers through: a null is a form bug. Say so instead of a dead click.
      if (!result) {
        console.error(`Diagnostic answers do not score (${FORM.version})`);
        setScoreFailed(true);
        return;
      }
      reportDiagnosticStep('completed', FORM.version);
      captureEvent('career_diagnostic_result_viewed', { form_version: FORM.version, segment: result.segment });
      setStep({ kind: 'result', result, origin: currentDiagnosticOrigin() });
      window.scrollTo({ top: 0 });
    } else setStep({ kind: 'screen', id: screens[position].id });
  }

  function start(): void {
    captureEvent('career_diagnostic_started', { form_version: FORM.version });
    reportDiagnosticStep('started', FORM.version);
    go(0, picks);
  }

  if (step.kind === 'intro') {
    return (
      <DiagnosticIntro copy={copy} title={long.intro.title} body={long.intro.body} photo={false}>
        <Button size="xl" onClick={start} className="mt-8">
          {long.intro.start}
          <ArrowRight aria-hidden="true" />
        </Button>
      </DiagnosticIntro>
    );
  }

  if (step.kind === 'result') {
    const { result, origin } = step;
    const answers = toAnswers(picks);
    const text = freeText.trim() || undefined;
    return (
      <DiagnosticResultView
        copy={copy}
        segment={result.segment}
        answers={answers}
        origin={origin}
        secondBrake={result.secondBrake}
        salaryGap={result.salaryGap}
        freeText={text}
        routing={{ cta: ctaRouting(result.classification) }}
      >
        <DiagnosticCapture
          copy={copy}
          formVersion={FORM.version}
          answers={answers}
          freeText={text}
          segment={result.segment}
        />
      </DiagnosticResultView>
    );
  }

  const screens = visibleScreens(FORM, picks.stage?.[0]);
  const position = screens.findIndex((screen) => screen.id === step.id);
  const screen = screens[position];

  function pick(question: LongQuestion, option: string): void {
    const multi = (question.max ?? 1) > 1;
    const nextPicks = {
      ...picks,
      [question.id]: multi ? toggle(question, picks[question.id] ?? [], option) : [option],
    };
    setPicks(nextPicks);
    if (isOneClick(screen)) go(position + 1, nextPicks);
  }

  function skip(): void {
    const nextPicks = { ...picks };
    for (const question of screen.questions) delete nextPicks[question.id];
    setPicks(nextPicks);
    go(position + 1, nextPicks);
  }

  return (
    <div className="mx-auto w-full max-w-xl">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => go(position - 1, picks)}
        className="mb-4 -ml-3 text-muted-foreground"
      >
        <ArrowLeft aria-hidden="true" />
        {copy.back}
      </Button>

      <div role="group" aria-labelledby="diagnostic-question">
        <DiagnosticProgress
          total={screens.length}
          current={position}
          label={copy.progress(position + 1, screens.length)}
        />
        {/* The tooltip opens under the whole title, so it never leaves a narrow screen. */}
        <div className="relative mt-2">
          <h1
            id="diagnostic-question"
            className="inline font-display font-extrabold text-3xl leading-tight text-foreground"
          >
            {long.screens[screen.id].title}
          </h1>
          {long.screens[screen.id].why && (
            <InfoTip text={long.screens[screen.id].why ?? ''} className="ml-2 align-middle" />
          )}
        </div>
        {long.screens[screen.id].note && (
          <p className="mt-2 text-sm text-muted-foreground">{long.screens[screen.id].note}</p>
        )}

        <div className="mt-6 space-y-6">
          {screen.questions.map((question) => (
            <QuestionField key={question.id} copy={copy} question={question} picks={picks} onPick={pick} />
          ))}
          {screen.freeText && (
            <div>
              <label htmlFor="diagnostic-free-text" className="text-sm text-foreground">
                {long.freeTextLabel}
              </label>
              <Textarea
                id="diagnostic-free-text"
                value={freeText}
                maxLength={CAREER_DIAGNOSTIC_LIMITS.freeText}
                placeholder={long.freeTextPlaceholder}
                onChange={(e) => setFreeText(e.target.value)}
                className="mt-1.5"
              />
              <p className="mt-1 text-right text-xs text-muted-foreground tabular-nums">
                {long.freeTextCount(freeText.length, CAREER_DIAGNOSTIC_LIMITS.freeText)}
              </p>
            </div>
          )}
        </div>

        {!isOneClick(screen) && (
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button
              size="xl"
              disabled={!screen.questions.every((question) => picks[question.id]?.length)}
              onClick={() => go(position + 1, picks)}
            >
              {long.continue}
              <ArrowRight aria-hidden="true" />
            </Button>
            {screen.optional && screen.questions.length > 0 && (
              <Button variant="ghost" size="xl" onClick={skip} className="text-muted-foreground">
                {long.skip}
              </Button>
            )}
          </div>
        )}
      </div>
      {scoreFailed && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {copy.capture.errors.generic}
        </p>
      )}
    </div>
  );
}

interface QuestionFieldProps {
  copy: ReturnType<typeof getDiagnosticCopy>;
  question: LongQuestion;
  picks: Picks;
  onPick: (question: LongQuestion, option: string) => void;
}

/** One question of a screen: the area dropdown or option cards. */
function QuestionField({ copy, question, picks, onPick }: QuestionFieldProps) {
  const long = copy.long;
  const labels = long.questions[question.id].options;
  const label = long.questions[question.id].label;
  const picked = picks[question.id] ?? [];
  const max = question.max ?? 1;
  // The exclusive option ("Nada") stands alone: it neither counts towards the cap nor gets a checkbox.
  const exclusivePicked = question.exclusive !== undefined && picked.includes(question.exclusive);
  const counted = picked.filter((option) => option !== question.exclusive).length;
  const full = max > 1 && counted >= max;

  if (question.id === 'area') {
    return (
      <label className="block text-sm text-foreground">
        {label}
        <NativeSelect
          value={picked[0] ?? ''}
          onChange={(e) => onPick(question, e.target.value)}
          className="mt-1.5 min-h-12 text-base"
        >
          <option value="" disabled>
            {long.areaPlaceholder}
          </option>
          {question.options.map((option) => (
            <option key={option} value={option}>
              {labels[option]}
            </option>
          ))}
        </NativeSelect>
      </label>
    );
  }

  return (
    <div role={label ? 'group' : undefined} aria-label={label}>
      {label && <p className="mb-2 text-sm text-foreground">{label}</p>}
      {max > 1 && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <p aria-live="polite" className="text-foreground">
            {full ? long.upToFull(max) : long.upTo(max)}
          </p>
          {!exclusivePicked && (
            <span className="shrink-0 text-muted-foreground tabular-nums">{long.picked(counted, max)}</span>
          )}
        </div>
      )}
      <div className={label ? 'grid grid-cols-2 gap-3 sm:grid-cols-3' : 'grid gap-3'}>
        {question.options.map((option) => {
          const selected = picked.includes(option);
          return (
            <DiagnosticOption
              key={option}
              selected={selected}
              disabled={full && !selected && option !== question.exclusive}
              multi={max > 1 && (option === question.exclusive ? 'space' : true)}
              onClick={() => onPick(question, option)}
            >
              {labels[option]}
            </DiagnosticOption>
          );
        })}
      </div>
    </div>
  );
}
