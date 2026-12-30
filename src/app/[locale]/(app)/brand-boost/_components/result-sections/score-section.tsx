'use client';

import { useTranslations } from 'next-intl';
import { ScoreCircle } from '@/components/shared/score-circle';
import { ResponsiveSection } from '@/components/shared/responsive-section';
import { ScoreBar } from '@/components/tools/score-bar';
import type { LinkedInReviewResponse } from '@/lib/types';

type ScoreSectionProps = {
  result: LinkedInReviewResponse;
};

/** Floor any non-finite subscore (undefined/NaN from partial LLM output) to 0. */
const safeScore = (n?: number): number => (Number.isFinite(n) ? (n as number) : 0);

/** Read a subscores object defensively  -  a partial/absent LLM payload must never leak `undefined` to the bars. */
function normalizeSubscores(subscores: LinkedInReviewResponse['subscores'] | undefined): {
  firstImpression: number;
  recruiterAppeal: number;
  keywordOptimization: number;
} {
  return {
    firstImpression: safeScore(subscores?.firstImpression),
    recruiterAppeal: safeScore(subscores?.recruiterAppeal),
    keywordOptimization: safeScore(subscores?.keywordOptimization),
  };
}

/** The score, the first-impression verdict (left out of a free preview) and the three subscores. */
export function ScoreSection({ result }: ScoreSectionProps): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results');
  const subscores = normalizeSubscores(result.subscores);

  return (
    <ResponsiveSection>
      <div className="flex flex-col items-center gap-6 md:flex-row md:gap-10">
        <ScoreCircle score={result.overallScore} showRing />
        <div className="w-full min-w-0 flex-1">
          {result.sevenSecondVerdict && (
            <p className="mb-4 text-lg font-bold leading-snug text-foreground md:mb-6 md:text-xl">
              {result.sevenSecondVerdict}
            </p>
          )}
          <div className="space-y-3">
            <ScoreBar label={t('firstImpression')} score={subscores.firstImpression} />
            <ScoreBar label={t('recruiterAppeal')} score={subscores.recruiterAppeal} />
            <ScoreBar label={t('keywords')} score={subscores.keywordOptimization} />
          </div>
        </div>
      </div>
    </ResponsiveSection>
  );
}
