'use client';

import { useTranslations } from 'next-intl';
import { KeywordGroup } from '@/components/shared/keyword-list';
import { ScoreBar } from '@/components/tools/score-bar';
import type { CVRoastResponse } from '@/lib/types';

type ATSSectionProps = {
  atsScore: CVRoastResponse['atsScore'];
};

export function ATSSection({ atsScore }: ATSSectionProps): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');

  return (
    <div className="space-y-6">
      <ScoreBar label={t('atsCompatibility')} score={atsScore.score} />

      <div className="grid gap-6 md:grid-cols-2">
        <KeywordGroup keywords={atsScore.keywordsFound} variant="found" title={t('keywordsFound')} />
        <KeywordGroup keywords={atsScore.keywordsMissing} variant="missing" title={t('keywordsMissing')} />
      </div>

      {atsScore.formatIssues.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-bold text-foreground">{t('formatIssues')}</h3>
          <ul className="list-disc space-y-1 pl-5 text-base text-foreground marker:text-muted-foreground md:text-sm">
            {atsScore.formatIssues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
