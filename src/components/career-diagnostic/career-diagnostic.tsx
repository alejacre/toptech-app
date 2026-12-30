'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { getDiagnosticCopy } from '@/lib/career-diagnostic/copy';
import { SHORT_FORM, scoreDiagnostic, type DiagnosticAnswer, type Segment } from '@/lib/career-diagnostic/engine';
import { currentDiagnosticOrigin, reportDiagnosticStep } from '@/lib/career-diagnostic/funnel-beacon';
import type { DiagnosticOrigin } from '@/lib/career-diagnostic/origin';
import { DiagnosticCapture } from './diagnostic-capture';
import { DiagnosticIntro } from './diagnostic-intro';
import { DiagnosticOption, DiagnosticProgress } from './diagnostic-parts';
import { DiagnosticResultView } from './diagnostic-result';

type Step =
  | { kind: 'intro' }
  | { kind: 'question'; index: number }
  | { kind: 'result'; segment: Segment; origin: DiagnosticOrigin };

const FORM = SHORT_FORM;

/**
 * The short career diagnostic: three one-click questions, then the result
 * right away (scored in the browser with the same engine the server uses),
 * with the optional email card under the video.
 */
export function CareerDiagnostic() {
  const locale = useLocale();
  const copy = getDiagnosticCopy(locale);
  const { captureEvent } = usePostHogCapture();

  const [step, setStep] = useState<Step>({ kind: 'intro' });
  const [scoreFailed, setScoreFailed] = useState(false);
  const [answers, setAnswers] = useState<DiagnosticAnswer[]>([]);

  /** The first question lives on the intro: picking an option starts the diagnostic. */
  function start(optionId: string): void {
    captureEvent('career_diagnostic_started', { form_version: FORM.version });
    reportDiagnosticStep('started', FORM.version);
    answer(0, optionId);
  }

  function answer(index: number, optionId: string): void {
    const questionId = FORM.questions[index].id;
    const next = [...answers.filter((a) => a.questionId !== questionId), { questionId, optionId }];
    setAnswers(next);
    if (index + 1 < FORM.questions.length) {
      setStep({ kind: 'question', index: index + 1 });
      return;
    }
    const result = scoreDiagnostic(FORM, next);
    // The UI only lets complete, valid answers through: a null is a form bug. Say so instead of a dead click.
    if (!result) {
      console.error(`Diagnostic answers do not score (${FORM.version})`);
      setScoreFailed(true);
      return;
    }
    reportDiagnosticStep('completed', FORM.version);
    captureEvent('career_diagnostic_result_viewed', { form_version: FORM.version, segment: result.segment });
    setStep({ kind: 'result', segment: result.segment, origin: currentDiagnosticOrigin() });
    window.scrollTo({ top: 0 });
  }

  function back(): void {
    if (step.kind === 'question')
      setStep(step.index <= 1 ? { kind: 'intro' } : { kind: 'question', index: step.index - 1 });
  }

  if (step.kind === 'result') {
    return (
      <DiagnosticResultView copy={copy} segment={step.segment} answers={answers} origin={step.origin}>
        <DiagnosticCapture copy={copy} formVersion={FORM.version} answers={answers} segment={step.segment} />
      </DiagnosticResultView>
    );
  }

  if (step.kind === 'intro') {
    return (
      <DiagnosticIntro copy={copy} title={copy.intro.title} body={copy.intro.body}>
        <h2 className="mt-8 font-bold text-foreground">{copy.intro.pick}</h2>
        <div className="mt-3 grid gap-3">
          {FORM.questions[0].options.map((option) => {
            const questionId = FORM.questions[0].id;
            const selected = answers.some((a) => a.questionId === questionId && a.optionId === option.id);
            return (
              <DiagnosticOption key={option.id} selected={selected} onClick={() => start(option.id)}>
                {copy.questions[questionId].options[option.id]}
              </DiagnosticOption>
            );
          })}
        </div>
      </DiagnosticIntro>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl">
      <Button variant="ghost" size="sm" onClick={back} className="mb-4 -ml-3 text-muted-foreground">
        <ArrowLeft aria-hidden="true" />
        {copy.back}
      </Button>

      {step.kind === 'question' && (
        <div role="group" aria-labelledby="diagnostic-question">
          <DiagnosticProgress
            total={FORM.questions.length}
            current={step.index}
            label={copy.progress(step.index + 1, FORM.questions.length)}
          />
          <h1
            id="diagnostic-question"
            className="mt-2 font-display font-extrabold text-3xl leading-tight text-foreground text-balance"
          >
            {copy.questions[FORM.questions[step.index].id].title}
          </h1>
          <div className="mt-6 grid gap-3">
            {FORM.questions[step.index].options.map((option) => {
              const questionId = FORM.questions[step.index].id;
              const selected = answers.some((a) => a.questionId === questionId && a.optionId === option.id);
              return (
                <DiagnosticOption key={option.id} selected={selected} onClick={() => answer(step.index, option.id)}>
                  {copy.questions[questionId].options[option.id]}
                </DiagnosticOption>
              );
            })}
          </div>
        </div>
      )}
      {scoreFailed && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {copy.capture.errors.generic}
        </p>
      )}
    </div>
  );
}
