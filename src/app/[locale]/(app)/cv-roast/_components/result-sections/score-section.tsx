'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';
import { ScoreCircle } from '@/components/shared/score-circle';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { ResponsiveSection } from '@/components/shared/responsive-section';
import { ScoreBar } from '@/components/tools/score-bar';
import { PERCENTILE_TONES } from '@/components/tools/percentile-tones';
import type { CVRoastResponse, PercentileCategory } from '@/lib/types';

const PERCENTILE_LABEL_KEYS: Record<PercentileCategory, string> = {
  very_competitive: 'percentileVeryCompetitive',
  competitive: 'percentileCompetitive',
  needs_improvement: 'percentileNeedsImprovement',
  needs_rework: 'percentileNeedsRework',
};

type ScoreSectionProps = {
  result: CVRoastResponse;
};

function MethodologyScores({ scores }: { scores: NonNullable<CVRoastResponse['methodologyScores']> }): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');
  return (
    <div className="space-y-3">
      <ScoreBar label={t('atsCompatibility')} score={scores.atsCompatibility} max={30} />
      <ScoreBar label={t('firstImpressionScore')} score={scores.firstImpression} max={25} />
      <ScoreBar label={t('contentAndAchievements')} score={scores.contentAchievements} max={30} />
      <ScoreBar label={t('professionalism')} score={scores.professionalism} max={15} />
    </div>
  );
}

export function ScoreSection({ result }: ScoreSectionProps): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');
  const [showMethodology, setShowMethodology] = useState(false);

  const percentileKey = PERCENTILE_LABEL_KEYS[result.percentile];
  const tone = STATUS_COLORS[percentileKey ? PERCENTILE_TONES[result.percentile] : 'accent'];
  const content = (
    <>
      <div className="flex flex-col md:flex-row items-center gap-4 sm:gap-6">
        <ScoreCircle score={result.overallScore} showRing />
        <div className="text-center md:text-left flex-1">
          <p className={cn('mb-1 text-sm', tone.text)}>{percentileKey ? t(percentileKey) : result.percentile}</p>
          <p className="text-lg font-bold leading-snug text-foreground md:text-xl">{result.sixSecondVerdict}</p>
        </div>
      </div>

      {result.methodologyScores && (
        <>
          {/* Desktop: Show methodology inline */}
          <div className="hidden sm:block mt-6 pt-6 border-t border-border">
            <h2 className="mb-4 font-display text-lg font-bold text-foreground">{t('scoringExplanation')}</h2>
            <MethodologyScores scores={result.methodologyScores} />
          </div>

          {/* Mobile: Button to open sheet */}
          <div className="sm:hidden mt-4 pt-4 border-t border-border/50">
            <Button
              onClick={() => setShowMethodology(true)}
              variant="ghost"
              className="w-full text-accent-link hover:text-accent-link/80 transition-colors"
            >
              {t('viewScoreBreakdown')}
            </Button>
          </div>
        </>
      )}
    </>
  );

  return (
    <>
      <ResponsiveSection>{content}</ResponsiveSection>

      {/* Mobile methodology sheet */}
      {result.methodologyScores && (
        <DetailSheet open={showMethodology} onOpenChange={setShowMethodology} title={t('scoringExplanation')}>
          <MethodologyScores scores={result.methodologyScores} />
        </DetailSheet>
      )}
    </>
  );
}
