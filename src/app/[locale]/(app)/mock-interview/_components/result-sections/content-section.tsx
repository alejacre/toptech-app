'use client';

import { useTranslations } from 'next-intl';
import type { MockInterviewResponse } from '@/lib/types';
import { BaseAnalysisSection } from './base-analysis-section';

interface ContentSectionProps {
  analysis: MockInterviewResponse['contentAnalysis'];
  maxScore: number;
}

export function ContentSection({ analysis, maxScore }: ContentSectionProps): React.ReactNode {
  const t = useTranslations('tools.mockInterview.results');

  const { score, relevance, depth, examples, feedback } = analysis;

  const aspects = [
    { label: t('aspects.relevance'), value: relevance },
    { label: t('aspects.depth'), value: depth },
    { label: t('aspects.examples'), value: examples },
  ];

  return (
    <BaseAnalysisSection title={t('content')} score={score} maxScore={maxScore} aspects={aspects} feedback={feedback} />
  );
}
