'use client';

import { use } from 'react';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useTranslations, useLocale } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';
import { FreePreviewUpsell } from '@/components/shared/free-preview-lock';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';
import { isTrialSpent } from '@/components/voice-interview/lib/setup-defaults';
import type { Id } from '../../../../../../convex/_generated/dataModel';

import { SavedResultPage, useSavedResultArgs } from '@/components/tools/saved-result-page';
import { TabbedResults } from './tabbed-results';
import { VoiceInterviewReport } from '@/components/voice-interview/voice-report';
import type { MockInterviewResponse } from '@/lib/types';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import { Link, useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import { formatRelativeDate } from '@/lib/utils/format-relative-date';
import { ArrowUp, ArrowDown } from 'lucide-react';

type Props = {
  params: Promise<{ id: string }>;
};

export default function MockInterviewDetailClient({ params }: Props) {
  const { id } = use(params);
  const interview = useQuery(api.mockInterviews.getById, useSavedResultArgs(id as Id<'mockInterviews'>));

  return (
    <SavedResultPage record={interview}>
      {(saved) =>
        saved.format === 'voice' ? (
          <>
            <VoiceInterviewReport interview={{ ...saved, format: 'voice' }} />
            <TrialReportUpsell />
          </>
        ) : (
          <LegacyInterviewResult interview={saved} id={id} />
        )
      }
    </SavedResultPage>
  );
}

type InterviewDoc = NonNullable<FunctionReturnType<typeof api.mockInterviews.getById>>;

/** A question-by-question answer from before the voice interview: kept read-only so history still opens. */
function LegacyInterviewResult({ interview, id }: { interview: InterviewDoc; id: string }) {
  const { push } = useRouter();
  const locale = useLocale();
  const t = useTranslations('tools.mockInterview.results');
  const tInterview = useTranslations('tools.mockInterview');
  const tDates = useTranslations('tools.common.dates');
  const otherAttempts = useQuery(api.mockInterviews.getByQuestion, { question: interview.question });

  const previousAttempts = otherAttempts?.filter((a) => a.id !== id) ?? [];
  const currentScore = interview.analysis.overallScore;

  return (
    <>
      {interview.sessionId && (
        <Link
          href={`/mock-interview/session/${interview.sessionId}`}
          className="inline-flex items-center gap-1 mb-4 text-sm text-accent-link underline underline-offset-2"
        >
          {tInterview('fullInterview.viewReport')}
        </Link>
      )}
      <TabbedResults
        result={interview.analysis as MockInterviewResponse}
        company={interview.company}
        companyName={interview.companyName}
        questionType={interview.questionType}
        onBack={() => push('/job-search')}
        seniorityLevel={interview.seniorityLevel as SeniorityLevel | undefined}
        fluencyMetrics={interview.fluencyMetrics ?? undefined}
      />

      {interview.followUps && interview.followUps.length > 0 && (
        <div className="mt-8 space-y-3">
          <h2 className="font-display text-lg font-bold text-foreground">{tInterview('results.followUpTranscript')}</h2>
          <ol className="divide-y divide-border">
            {interview.followUps.map((followUp) => (
              <li key={followUp.question} className="space-y-1 py-4 first:pt-0 last:pb-0">
                <p className="font-bold text-foreground">{followUp.question}</p>
                <p className="text-foreground">{followUp.response}</p>
              </li>
            ))}
          </ol>
        </div>
      )}

      {previousAttempts.length > 0 && (
        <div className="mt-8 space-y-3">
          <h2 className="font-display text-lg font-bold text-foreground">{t('previousAttempts')}</h2>
          <div className="space-y-2">
            {previousAttempts.map((attempt) => {
              const delta = currentScore - attempt.score;
              const isImprovement = delta > 0;
              const deltaClasses = cn(
                'flex items-center gap-0.5 text-xs font-normal',
                isImprovement ? 'text-success' : 'text-destructive',
              );

              return (
                <Link key={attempt.id} href={`/mock-interview/${attempt.id}`} className="block">
                  <div className="flex items-center justify-between p-3 bg-card border border-border rounded-lg hover:border-accent/30 transition-all">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className={cn('text-sm font-bold tabular-nums', getScoreColors(attempt.score).text)}>
                        {attempt.score}/100
                      </span>
                      {delta !== 0 && (
                        <span className={deltaClasses}>
                          {isImprovement ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
                          {Math.abs(delta)}
                        </span>
                      )}
                      {attempt.title && <span className="text-sm text-foreground truncate">{attempt.title}</span>}
                    </div>
                    <span className="flex-shrink-0 text-xs text-muted-foreground">
                      {formatRelativeDate(attempt.createdAt, tDates, locale)}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

/** Under a report once the free trial minutes are spent: what Pro adds. */
function TrialReportUpsell() {
  const t = useTranslations('tools.mockInterview.end');
  const quota = useQuery(api.voiceInterviews.getMyQuota);
  if (!isTrialSpent(quota)) return null;
  return (
    <FreePreviewUpsell
      feature="interview"
      title={t('trialTitle', { total: PLAN_LIMITS_DISPLAY.free.mockInterview })}
      body={t('trialBody', { minutes: PLAN_LIMITS_DISPLAY.pro.mockInterview })}
      cta={t('trialCta')}
      className="mt-6"
    />
  );
}
