'use client';

import { useTranslations } from 'next-intl';
import { KeywordGroup } from '@/components/shared/keyword-list';
import { ScoreBar } from '@/components/tools/score-bar';
import type { LinkedInReviewResponse } from '@/lib/types';

type KeywordsSectionProps = {
  keywordAnalysis: LinkedInReviewResponse['keywordAnalysis'];
  keywordDensity?: LinkedInReviewResponse['keywordDensity'];
};

export function KeywordsSection({ keywordAnalysis, keywordDensity }: KeywordsSectionProps): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results');

  return (
    <>
      <div className="space-y-8">
        <p className="text-foreground">{keywordAnalysis.tip}</p>

        <div className="grid gap-6 md:grid-cols-2">
          <KeywordGroup keywords={keywordAnalysis.missing} variant="missing" title={t('keywordsMissing')} />
          <KeywordGroup keywords={keywordAnalysis.found} variant="found" title={t('keywordsFound')} />
        </div>

        {keywordDensity && (
          <div className="space-y-4">
            <ScoreBar label={t('keywordDensity')} score={keywordDensity.overallDensityScore} />
            {keywordDensity.roleKeywords.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-bold text-foreground">{t('roleKeywords')}</h3>
                <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                  {keywordDensity.roleKeywords.map((kw, i) => (
                    <div key={i} className="flex gap-1.5">
                      <dt className="text-foreground">{kw.keyword}</dt>
                      <dd className="tabular-nums text-muted-foreground">{t('keywordTimes', { count: kw.count })}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
