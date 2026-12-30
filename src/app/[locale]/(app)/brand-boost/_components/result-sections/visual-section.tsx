'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import type { LinkedInReviewResponse } from '@/lib/types';

type VisualSectionProps = {
  visualAnalysis: NonNullable<LinkedInReviewResponse['visualAnalysis']>;
};

function VisualItem({ label, score, feedback }: { label: string; score: number; feedback: string }): React.ReactNode {
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 className="font-bold text-foreground">{label}</h3>
        <span className={cn('font-bold tabular-nums', getScoreColors(score).text)}>{score}/100</span>
      </div>
      <p className="text-foreground">{feedback}</p>
    </li>
  );
}

export function VisualSection({ visualAnalysis: va }: VisualSectionProps): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results');

  return (
    <>
      <ul className="divide-y divide-border">
        <VisualItem label={t('banner')} score={va.bannerScore} feedback={va.bannerFeedback} />
        <VisualItem label={t('profilePhoto')} score={va.photoScore} feedback={va.photoFeedback} />
        <VisualItem label={t('visualCoherence')} score={va.visualCoherence} feedback={va.visualTip} />
      </ul>
    </>
  );
}
