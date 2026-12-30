'use client';

import { useTranslations } from 'next-intl';
import type { MockInterviewResponse } from '@/lib/types';
import { BaseAnalysisSection } from './base-analysis-section';

interface ImpactSectionProps {
  analysis: MockInterviewResponse['impactAnalysis'];
  maxScore: number;
}

export function ImpactSection({ analysis, maxScore }: ImpactSectionProps): React.ReactNode {
  const t = useTranslations('tools.mockInterview.results');

  const { score, metrics, results, learnings, feedback } = analysis;

  const aspects = [
    { label: t('aspects.metrics'), value: metrics },
    { label: t('aspects.results'), value: results },
    { label: t('aspects.learnings'), value: learnings },
  ];

  return (
    <BaseAnalysisSection title={t('impact')} score={score} maxScore={maxScore} aspects={aspects} feedback={feedback} />
  );
}
