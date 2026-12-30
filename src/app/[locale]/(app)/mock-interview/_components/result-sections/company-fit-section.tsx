'use client';

import { useTranslations } from 'next-intl';
import type { MockInterviewResponse } from '@/lib/types';
import { FeedbackList, ResultSectionHeader, ScoreOutOf } from './result-section-header';

interface CompanyFitSectionProps {
  analysis: MockInterviewResponse['companyFitAnalysis'];
  /** Display name of the company the answer was graded against. */
  company: string;
  maxScore: number;
}

export function CompanyFitSection({ analysis, company, maxScore }: CompanyFitSectionProps) {
  const t = useTranslations('tools.mockInterview.results');
  const { score, alignment, values, feedback } = analysis;

  return (
    <div className="space-y-6">
      <ResultSectionHeader title={t('alignmentWith', { company })}>
        <ScoreOutOf score={score} maxScore={maxScore} />
      </ResultSectionHeader>

      <p className="text-foreground">{alignment}</p>

      <FeedbackList title={t('valuesShown')} points={values} />
      <FeedbackList title={t('improveFit')} points={feedback} />
    </div>
  );
}
