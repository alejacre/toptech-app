'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ArrowRight, Loader2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { summarizeSession, type SessionDimension } from '@/lib/mock-interview/session';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import type { MockInterviewResponse } from '@/lib/types';
import { api } from '../../../../../../convex/_generated/api';
import { getScoreColors } from '@/lib/constants/design-tokens';

interface SessionReportProps {
  sessionId: string;
}

const DIMENSIONS: SessionDimension[] = ['content', 'structure', 'impact', 'fit'];

/** Read-only report of a legacy question-by-question interview, rebuilt from its persisted answers. */
export function SessionReport({ sessionId }: SessionReportProps) {
  const t = useTranslations('tools.mockInterview.fullInterview');
  const tResults = useTranslations('tools.mockInterview.results');
  const rows = useQuery(api.mockInterviews.getSession, { sessionId });

  if (rows === undefined) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const summary = summarizeSession(
    rows.map((row) => ({
      analysis: row.analysis as MockInterviewResponse,
      seniorityLevel: row.seniorityLevel as SeniorityLevel | undefined,
    })),
  );

  if (!summary) {
    return <p className="text-sm text-muted-foreground text-center py-12">{t('notFound')}</p>;
  }

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
        {t('reportTitle')}
      </h1>

      <div className="bg-card border border-border rounded-lg p-4 md:p-6 space-y-5">
        <div className="flex items-baseline gap-2">
          <span className={cn('text-4xl font-bold', getScoreColors(summary.averageScore).text)}>
            {summary.averageScore}
          </span>
          <span className="text-muted-foreground">/ 100</span>
          <span className="text-sm text-muted-foreground ml-2">{t('averageScore')}</span>
        </div>

        <div className="space-y-3">
          {DIMENSIONS.map((key) => (
            <div key={key} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-foreground">{tResults(`steps.${key}`)}</span>
                <span className="text-muted-foreground">{summary.dimensions[key]}%</span>
              </div>
              <div className="h-2 rounded-full bg-secondary overflow-hidden">
                <div className="h-full rounded-full bg-accent" style={{ width: `${summary.dimensions[key]}%` }} />
              </div>
            </div>
          ))}
        </div>

        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">{t('strongest')}</dt>
            <dd className="text-foreground">{tResults(`steps.${summary.strongest}`)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{t('weakest')}</dt>
            <dd className="text-foreground">{tResults(`steps.${summary.weakest}`)}</dd>
          </div>
        </dl>

        {summary.focusActions.length > 0 && (
          <div>
            <h2 className="mb-2 font-display text-lg font-bold text-foreground">{t('focusTitle')}</h2>
            <ul className="list-disc space-y-1.5 pl-5 text-foreground marker:text-muted-foreground">
              {summary.focusActions.map((action) => (
                <li key={action}>{action}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h2 className="font-display text-lg font-bold text-foreground">{t('answersTitle')}</h2>
        {rows.map((row) => (
          <Link key={row.id} href={`/mock-interview/${row.id}`} className="block">
            <div className="flex items-center justify-between gap-3 p-3 bg-card border border-border rounded-lg hover:border-accent/30 transition-colors">
              <p className="text-sm text-foreground line-clamp-2">{row.question}</p>
              <span className="flex items-center gap-2 flex-shrink-0">
                <span className={cn('text-sm font-bold', getScoreColors(row.analysis.overallScore).text)}>
                  {row.analysis.overallScore}/100
                </span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
