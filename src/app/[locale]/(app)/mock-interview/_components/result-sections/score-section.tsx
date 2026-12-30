'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { MockInterviewResponse } from '@/lib/types';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import { getScoreMaxes } from '@/lib/ai/prompts/mock-interview-prompts';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';
import { ScoreCircle } from '@/components/shared/score-circle';
import { ScoreBar } from '@/components/tools/score-bar';
import { PERCENTILE_TONES } from '@/components/tools/percentile-tones';

interface ScoreSectionProps {
  result: MockInterviewResponse;
  seniorityLevel?: SeniorityLevel;
}

export function ScoreSection({ result, seniorityLevel }: ScoreSectionProps): React.ReactNode {
  const t = useTranslations('tools.mockInterview.results');
  const { overallScore, percentile, verdict, contentAnalysis, structureAnalysis, impactAnalysis, companyFitAnalysis } =
    result;

  const maxes = getScoreMaxes(seniorityLevel);
  const percentileInfo =
    percentile in PERCENTILE_TONES
      ? { label: t(`percentile.${percentile}`), color: STATUS_COLORS[PERCENTILE_TONES[percentile]].text }
      : { label: percentile, color: 'text-muted-foreground' };

  const scoreBreakdown = [
    { label: t('content'), score: contentAnalysis.score, max: maxes.content },
    { label: t('structure'), score: structureAnalysis.score, max: maxes.structure },
    { label: t('impact'), score: impactAnalysis.score, max: maxes.impact },
    { label: t('companyFit'), score: companyFitAnalysis.score, max: maxes.fit },
  ];

  return (
    <div className="flex flex-col items-center gap-6 md:flex-row md:gap-10">
      <ScoreCircle score={overallScore} showRing />
      <div className="w-full min-w-0 flex-1 space-y-6">
        <div className="text-center md:text-left">
          <p className={cn('mb-1 text-sm', percentileInfo.color)}>{percentileInfo.label}</p>
          <p className="text-lg font-bold leading-snug text-foreground">{verdict}</p>
        </div>
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {scoreBreakdown.map((item) => (
            <ScoreBar key={item.label} label={item.label} score={item.score} max={item.max} />
          ))}
        </div>
      </div>
    </div>
  );
}
