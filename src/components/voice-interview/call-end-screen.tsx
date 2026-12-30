'use client';

import { useTranslations } from 'next-intl';
import { AlertTriangle, MessageSquareOff, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/shared/spinner';
import { IconCircle } from '@/components/shared/icon-circle';
import { FreePreviewUpsell } from '@/components/shared/free-preview-lock';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';
import { cn } from '@/lib/utils';
import type { TranscriptTurn } from './lib/captions';
import { formatClock } from './lib/call-protocol';

export type EndPhase = 'saving' | 'preparing' | 'noAnswers' | 'notSaved' | 'analysisFailed';

interface CallEndScreenProps {
  phase: EndPhase;
  transcript: TranscriptTurn[];
  seconds: number;
  onRetryAnalysis: () => void;
  onNewInterview: () => void;
  /** Free plan: the trial minutes are spent; say what Pro gives. */
  trial?: boolean;
}

function TranscriptList({ transcript }: { transcript: TranscriptTurn[] }) {
  const t = useTranslations('tools.mockInterview.call');
  return (
    <ol className="space-y-4">
      {transcript.map((turn, index) => {
        const isInterviewer = turn.speaker === 'interviewer';
        return (
          // Turns never reorder once the call has ended, so the position is the identity.
          <li key={index} className="grid gap-1 sm:grid-cols-[5rem_minmax(0,1fr)] sm:gap-4">
            <span className={cn('text-sm font-bold', isInterviewer ? 'text-accent-link' : 'text-foreground')}>
              {isInterviewer ? t('interviewerName') : t('you')}
            </span>
            <p
              className={cn(
                'whitespace-pre-wrap break-words leading-relaxed',
                isInterviewer ? 'text-muted-foreground' : 'text-foreground',
              )}
            >
              {turn.text}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function PreparingMessage() {
  const t = useTranslations('tools.mockInterview.end');
  return (
    <div role="status" className="flex items-start gap-4">
      <IconCircle size="sm" tone="accent">
        <Spinner size="md" decorative />
      </IconCircle>
      <div>
        <h2 className="font-display text-xl font-extrabold text-foreground">{t('preparingTitle')}</h2>
        <p className="mt-1 text-sm text-muted-foreground text-pretty">{t('preparingBody')}</p>
      </div>
    </div>
  );
}

const PROBLEM_COPY = {
  noAnswers: { title: 'noAnswersTitle', body: 'noAnswersBody' },
  notSaved: { title: 'notSavedTitle', body: 'notSavedBody' },
  analysisFailed: { title: 'analysisFailedTitle', body: 'analysisFailedBody' },
} as const;

function ProblemMessage({
  phase,
  onRetryAnalysis,
  onNewInterview,
}: {
  phase: keyof typeof PROBLEM_COPY;
  onRetryAnalysis: () => void;
  onNewInterview: () => void;
}) {
  const t = useTranslations('tools.mockInterview.end');
  const canRetry = phase === 'analysisFailed';
  return (
    <div role="alert" className="flex flex-col items-start gap-4 sm:flex-row">
      <IconCircle
        icon={phase === 'noAnswers' ? MessageSquareOff : AlertTriangle}
        tone={canRetry ? 'danger' : 'neutral'}
        size="sm"
      />
      <div className="flex-1">
        <h2 className="font-display text-xl font-extrabold text-foreground text-balance">
          {t(PROBLEM_COPY[phase].title)}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground text-pretty">{t(PROBLEM_COPY[phase].body)}</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          {canRetry && (
            <Button size="lg" onClick={onRetryAnalysis} className="gap-2">
              <RotateCcw className="size-4" />
              {t('retryAnalysis')}
            </Button>
          )}
          <Button variant={canRetry ? 'outline' : 'default'} size="lg" onClick={onNewInterview}>
            {t('newInterview')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * After the call: a quiet wait while Marina's feedback is prepared, with the
 * conversation still on screen, or a clear way forward when there is nothing
 * to analyze or the analysis failed.
 */
export function CallEndScreen({
  phase,
  transcript,
  seconds,
  onRetryAnalysis,
  onNewInterview,
  trial = false,
}: CallEndScreenProps) {
  const t = useTranslations('tools.mockInterview.end');
  const header =
    phase === 'saving' || phase === 'preparing' ? (
      <PreparingMessage />
    ) : (
      <ProblemMessage phase={phase} onRetryAnalysis={onRetryAnalysis} onNewInterview={onNewInterview} />
    );

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-lg border border-border bg-card p-5 md:p-8">{header}</div>

      {trial && (
        <FreePreviewUpsell
          feature="interview"
          title={t('trialTitle', { total: PLAN_LIMITS_DISPLAY.free.mockInterview })}
          body={t('trialBody', { minutes: PLAN_LIMITS_DISPLAY.pro.mockInterview })}
          cta={t('trialCta')}
        />
      )}

      {transcript.length > 0 && (
        <section aria-labelledby="voice-end-transcript" className="space-y-4 px-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
            <h3 id="voice-end-transcript" className="font-display text-lg font-bold text-foreground">
              {t('transcriptTitle')}
            </h3>
            {seconds > 0 && (
              <span className="text-sm text-muted-foreground tabular-nums">
                {t('duration', { time: formatClock(seconds) })}
              </span>
            )}
          </div>
          <TranscriptList transcript={transcript} />
        </section>
      )}
    </section>
  );
}
