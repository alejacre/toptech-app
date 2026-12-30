'use client';

import { useTranslations } from 'next-intl';
import { FeedbackList, ResultSectionHeader, ScoreOutOf } from './result-section-header';

interface BaseAnalysisSectionProps {
  title: string;
  score: number;
  maxScore: number;
  aspects: { label: string; value: string }[];
  feedback: string[];
}

export function BaseAnalysisSection({
  title,
  score,
  maxScore,
  aspects,
  feedback,
}: BaseAnalysisSectionProps): React.ReactNode {
  const t = useTranslations('tools.mockInterview.results');
  return (
    <div className="space-y-6">
      <ResultSectionHeader title={title}>
        <ScoreOutOf score={score} maxScore={maxScore} />
      </ResultSectionHeader>

      <dl className="grid gap-4 sm:grid-cols-3 sm:gap-6">
        {aspects.map((aspect) => (
          <div key={aspect.label}>
            <dt className="mb-1 font-bold text-foreground">{aspect.label}</dt>
            <dd className="text-foreground">{aspect.value}</dd>
          </div>
        ))}
      </dl>

      <FeedbackList title={t('toImprove')} points={feedback} />
    </div>
  );
}
