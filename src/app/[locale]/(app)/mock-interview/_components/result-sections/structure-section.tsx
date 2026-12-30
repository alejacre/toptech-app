'use client';

import { useTranslations } from 'next-intl';
import type { MockInterviewResponse } from '@/lib/types';
import type { QuestionType } from '@/lib/ai/prompts/mock-interview-prompts';
import { BaseAnalysisSection } from './base-analysis-section';

interface StructureSectionProps {
  analysis: MockInterviewResponse['structureAnalysis'];
  maxScore: number;
  questionType?: QuestionType;
}

/** `starMethod` holds the STAR read for stories, the framework for cases, the reasoning for technical answers. */
const METHOD_LABEL_KEY = { behavioral: 'starMethod', case: 'framework', technical: 'reasoning' } as const;

export function StructureSection({ analysis, maxScore, questionType }: StructureSectionProps): React.ReactNode {
  const t = useTranslations('tools.mockInterview.results');

  const { score, starMethod, clarity, flow, feedback } = analysis;

  const aspects = [
    { label: t(`aspects.${METHOD_LABEL_KEY[questionType ?? 'behavioral']}`), value: starMethod },
    { label: t('aspects.clarity'), value: clarity },
    { label: t('aspects.flow'), value: flow },
  ];

  return (
    <BaseAnalysisSection
      title={t('structure')}
      score={score}
      maxScore={maxScore}
      aspects={aspects}
      feedback={feedback}
    />
  );
}
