'use client';

import { ArrowRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { ScoreCircle } from '@/components/shared/score-circle';
import { NextStepsBanner } from '@/components/shared/next-steps-banner';
import { LinkRunPrompt } from '@/components/job-search/link-run-prompt';
import { getScoreColors, getScoreTone } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';
import { getTool, type ToolId } from '@/lib/tool-catalogue';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import { companyLabel, isNamedCompany } from '@/lib/voice-interview/companies';
import { COMPANY_ICONS } from './company-pill-selector';
import { VoiceTranscript } from './voice-transcript';
import { VoiceCoachTips } from './voice-coach-tips';
import {
  normalizeCoachTips,
  normalizeTranscript,
  normalizeVoiceAnalysis,
  type VoiceInterviewRow,
  type VoiceNextStepTool,
  type VoiceQuestionScore,
} from './types';

/** The tool each next step the analysis names opens. */
const NEXT_STEP_TOOLS: Record<Exclude<VoiceNextStepTool, 'none'>, ToolId> = {
  resume: 'resumeBuilder',
  coverLetter: 'coverLetter',
  practice: 'mockInterview',
};

const LINK_FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

function ReportSection({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const headingId = `voice-report-${id}`;
  return (
    <section aria-labelledby={headingId} className="space-y-5">
      <h2 id={headingId} className="font-display text-xl font-bold text-balance text-foreground md:text-2xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

function QuestionScore({ score }: { score: number }) {
  return <span className={cn('shrink-0 text-sm font-bold tabular-nums', getScoreColors(score).text)}>{score}/100</span>;
}

function QuestionRow({ item }: { item: VoiceQuestionScore }) {
  const t = useTranslations('tools.mockInterview.voiceReport');
  return (
    <li className="space-y-2 py-5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        <h3 className="font-bold leading-snug text-foreground text-pretty">{item.question}</h3>
        <QuestionScore score={item.score} />
      </div>
      {item.summary && <p className="leading-relaxed text-muted-foreground">{item.summary}</p>}
      {item.missing.length > 0 && (
        <div className="pt-1">
          <p className="text-sm font-bold text-foreground">{t('missingLabel')}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-foreground marker:text-muted-foreground">
            {item.missing.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function formatDuration(seconds: number | undefined, t: ReturnType<typeof useTranslations>): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) return t('durationSeconds', { seconds: Math.round(seconds) });
  return t('durationMinutes', { minutes: Math.round(seconds / 60) });
}

interface VoiceInterviewReportProps {
  interview: VoiceInterviewRow;
}

interface ReportHeaderProps {
  interview: VoiceInterviewRow;
  company: CompanyType;
  companyLabel: string;
  analysis: ReturnType<typeof normalizeVoiceAnalysis>;
}

/** Who, what and when, then the score and verdict. */
function ReportHeader({ interview, company, companyLabel, analysis }: ReportHeaderProps) {
  const t = useTranslations('tools.mockInterview.voiceReport');
  const format = useFormatter();
  const role = interview.role?.trim() || t('defaultRole');
  const typeLabel = interview.interviewType ? t(`types.${interview.interviewType}`) : null;
  const duration = formatDuration(interview.durationSeconds, t);
  const date = new Date(interview.createdAt);
  const dateLabel = Number.isNaN(date.getTime())
    ? null
    : format.dateTime(date, { day: 'numeric', month: 'long', year: 'numeric' });

  const meta = [companyLabel, typeLabel, duration, dateLabel].filter((part): part is string => Boolean(part));

  return (
    <header className="space-y-8">
      <div className="flex items-start gap-4">
        {company !== 'general' && (
          <div aria-hidden className="flex size-14 shrink-0 items-center justify-center">
            {COMPANY_ICONS[company]}
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <h1 className="font-display text-2xl font-extrabold leading-tight text-balance text-foreground md:text-3xl">
            {role}
          </h1>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {meta.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </p>
        </div>
      </div>

      {analysis ? (
        <div className="flex flex-col items-start gap-6 border-y border-border py-6 sm:flex-row sm:items-center sm:gap-8 md:py-8">
          <div aria-hidden>
            <ScoreCircle score={analysis.overallScore} showRing label={t('outOf')} />
          </div>
          <div className="min-w-0 space-y-2">
            <p className="sr-only">{t('scoreSr', { score: analysis.overallScore })}</p>
            {/* The band in words, as on the CV Roast report, so the ring colour is never the only cue. */}
            <p className={cn('text-sm', getScoreColors(analysis.overallScore).text)}>
              {t(`scoreBand.${getScoreTone(analysis.overallScore)}`)}
            </p>
            {analysis.verdict && (
              <p className="text-lg leading-relaxed text-foreground text-pretty md:text-xl">{analysis.verdict}</p>
            )}
          </div>
        </div>
      ) : (
        <p role="status" className="border-y border-border py-6 leading-relaxed text-muted-foreground">
          {t('analysisUnavailable')}
        </p>
      )}
    </header>
  );
}

/** Everything the analysis says, in reading order; each part appears only when it has content. */
function AnalysisSections({ analysis }: { analysis: NonNullable<ReturnType<typeof normalizeVoiceAnalysis>> }) {
  const t = useTranslations('tools.mockInterview.voiceReport');
  return (
    <>
      {analysis.questions.length > 0 && (
        <ReportSection id="questions" title={t('questionsTitle')}>
          <ol className="divide-y divide-border">
            {analysis.questions.map((item, index) => (
              <QuestionRow key={`${index}-${item.question}`} item={item} />
            ))}
          </ol>
        </ReportSection>
      )}

      {analysis.strengths.length > 0 && (
        <ReportSection id="strengths" title={t('strengthsTitle')}>
          <ul className="list-disc space-y-2 pl-5 leading-relaxed text-foreground marker:text-muted-foreground">
            {analysis.strengths.map((strength) => (
              <li key={strength}>{strength}</li>
            ))}
          </ul>
        </ReportSection>
      )}

      {analysis.gaps.length > 0 && (
        <ReportSection id="gaps" title={t('gapsTitle')}>
          <ul className="divide-y divide-border">
            {analysis.gaps.map((gap) => (
              <li key={gap.point} className="space-y-3 py-5 first:pt-0 last:pb-0">
                <p className="font-bold leading-relaxed text-foreground">{gap.point}</p>
                {gap.quote && (
                  <figure>
                    <figcaption className="text-xs text-muted-foreground">{t('gapQuoteCaption')}</figcaption>
                    <blockquote className="leading-relaxed text-muted-foreground">
                      <q>{gap.quote}</q>
                    </blockquote>
                  </figure>
                )}
              </li>
            ))}
          </ul>
        </ReportSection>
      )}

      {analysis.weakestAnswer && (
        <ReportSection id="weakest" title={t('weakestTitle')}>
          {analysis.weakestAnswer.question && (
            <p className="leading-relaxed text-muted-foreground">
              <span className="font-bold text-foreground">{t('weakestQuestionLabel')}</span>{' '}
              {analysis.weakestAnswer.question}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-lg bg-muted p-5">
              <h3 className="text-sm font-bold text-muted-foreground">{t('weakestOriginal')}</h3>
              <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
                {analysis.weakestAnswer.original || t('weakestOriginalEmpty')}
              </p>
            </div>
            <div className="space-y-2 rounded-lg bg-accent/10 p-5">
              <h3 className="text-sm font-bold text-accent-link">{t('weakestImproved')}</h3>
              <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
                {analysis.weakestAnswer.improved}
              </p>
            </div>
          </div>
          {analysis.weakestAnswer.why && (
            <div className="space-y-1">
              <h3 className="font-bold text-foreground">{t('weakestWhy')}</h3>
              <p className="leading-relaxed text-muted-foreground">{analysis.weakestAnswer.why}</p>
            </div>
          )}
        </ReportSection>
      )}

      {analysis.deliveryNotes && (
        <ReportSection id="delivery" title={t('deliveryTitle')}>
          <p className="leading-relaxed text-foreground">{analysis.deliveryNotes}</p>
        </ReportSection>
      )}

      {analysis.nextSteps.length > 0 && (
        <ReportSection id="next" title={t('nextStepsTitle')}>
          <ol className="divide-y divide-border border-y border-border">
            {analysis.nextSteps.map((step) => (
              <li
                key={step.action}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
              >
                <p className="leading-relaxed text-foreground">{step.action}</p>
                {step.tool !== 'none' && (
                  <Button asChild variant="outline" className={cn('shrink-0 self-start sm:self-auto', LINK_FOCUS)}>
                    <Link href={getTool(NEXT_STEP_TOOLS[step.tool]).href}>
                      {t(`nextStepLinks.${step.tool}`)}
                      <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </ReportSection>
      )}
    </>
  );
}

/** Report of one voice mock interview: verdict first, then what to change, then the record. */
export function VoiceInterviewReport({ interview }: VoiceInterviewReportProps) {
  const t = useTranslations('tools.mockInterview.voiceReport');

  const analysis = normalizeVoiceAnalysis(interview.analysis);
  const transcript = normalizeTranscript(interview.transcript);
  const coachTips = normalizeCoachTips(interview.coachTips);

  const company: CompanyType = isNamedCompany(interview.company) ? interview.company : 'general';
  const label = companyLabel(interview.company, interview.companyName) ?? t('generalCompany');

  return (
    <div className="mx-auto max-w-4xl">
      <article className="space-y-12 md:space-y-14">
        <ReportHeader interview={interview} company={company} companyLabel={label} analysis={analysis} />

        {analysis && <AnalysisSections analysis={analysis} />}

        <VoiceCoachTips tips={coachTips} />

        <section aria-label={t('transcriptToggle')}>
          <VoiceTranscript turns={transcript} />
        </section>

        <div>
          <Button asChild size="lg" className={cn('w-full sm:w-auto', LINK_FOCUS)}>
            <Link href={getTool('mockInterview').href}>{t('practiceAgain')}</Link>
          </Button>
        </div>
      </article>

      <NextStepsBanner completedTool="mockInterview" jobId={interview.jobApplicationId ?? null} />
      {!interview.jobApplicationId && (
        <div className="mt-6">
          <LinkRunPrompt feature="mockInterview" resultId={interview._id} quiet />
        </div>
      )}
    </div>
  );
}
