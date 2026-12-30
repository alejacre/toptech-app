'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { FeatureJobError } from '@/components/shared/feature-job-error';
import type { ResumeQuestion } from '@/lib/ai/utils/validate-resume-questions';
import type { QuestionsPhase } from '../../_hooks/use-resume-questions';

interface QuestionsPanelProps {
  open: boolean;
  phase: QuestionsPhase;
  error: string | null;
  currentText: string;
  questions: ResumeQuestion[];
  onRewrite: (answers: Array<{ question: string; answer: string }>) => void;
  onRetry: () => void;
  onClose: () => void;
}

function QuestionField({
  question,
  value,
  onChange,
}: {
  question: ResumeQuestion;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = useTranslations('tools.resumeBuilder.questions');
  const id = useId();
  return (
    <li className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-bold text-foreground">
        {question.question}
      </label>
      {question.why && <p className="text-xs text-muted-foreground">{question.why}</p>}
      <Textarea
        id={id}
        rows={2}
        maxLength={300}
        value={value}
        placeholder={t('answerPlaceholder')}
        onChange={(e) => onChange(e.target.value)}
      />
      {question.suggestion && (
        <p className="text-xs text-muted-foreground">
          {question.source ? t('fromMaterial', { source: question.source }) : t('fromCv')}
        </p>
      )}
    </li>
  );
}

/**
 * The questions the AI asks before a rewrite, with answers pre-filled from the
 * person's material when it found them. Answering is optional; the rewrite
 * that follows was paid by the questions, so it costs nothing more.
 */
export function QuestionsPanel({
  open,
  phase,
  error,
  currentText,
  questions,
  onRewrite,
  onRetry,
  onClose,
}: QuestionsPanelProps) {
  const t = useTranslations('tools.resumeBuilder.questions');
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const valueOf = (i: number) => answers[i] ?? questions[i]?.suggestion ?? '';
  const filled = questions.map((q, i) => ({ question: q.question, answer: valueOf(i).trim() })).filter((a) => a.answer);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setAnswers({});
          onClose();
        }
      }}
    >
      <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto scrollbar-hide sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t('title')}</SheetTitle>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </SheetHeader>

        {currentText && (
          <div className="rounded-lg bg-muted p-3">
            <p className="mb-1 text-xs text-muted-foreground">{t('current')}</p>
            <p className="whitespace-pre-line text-sm text-foreground">{currentText}</p>
          </div>
        )}

        {(phase === 'requesting' || phase === 'running') && (
          <div role="status" aria-live="polite" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-accent-link" />
            {t('thinking')}
          </div>
        )}

        {phase === 'error' && error && <FeatureJobError message={error} onRetry={onRetry} />}

        {phase === 'ready' && (
          <>
            {questions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('nothingToAsk')}</p>
            ) : (
              <ol className="space-y-5">
                {questions.map((question, i) => (
                  <QuestionField
                    key={`${question.question}-${i}`}
                    question={question}
                    value={valueOf(i)}
                    onChange={(value) => setAnswers((prev) => ({ ...prev, [i]: value }))}
                  />
                ))}
              </ol>
            )}
            <div className="mt-auto space-y-2 border-t border-border pt-3">
              <Button
                type="button"
                className="w-full"
                onClick={() => {
                  onRewrite(filled);
                  setAnswers({});
                }}
              >
                {filled.length > 0 ? t('rewrite') : t('rewriteWithout')}
              </Button>
              <p className="text-center text-xs text-muted-foreground">{t('costNote')}</p>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
