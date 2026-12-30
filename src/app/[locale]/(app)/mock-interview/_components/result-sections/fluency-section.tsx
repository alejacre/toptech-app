'use client';

import { useTranslations } from 'next-intl';
import type { FluencyMetrics } from '@/lib/ai/utils/fluency';
import { getScoreColors } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';
import { ResultSectionHeader } from './result-section-header';

// Single source of truth for the metrics shape lives in the fluency util.
export type FluencyMetricsView = FluencyMetrics;

interface FluencySectionProps {
  metrics: FluencyMetricsView;
}

/** Colours the score with the shared score rule, like the other result scores. */
export function FluencySection({ metrics }: FluencySectionProps) {
  const t = useTranslations('tools.mockInterview.results.fluency');

  const stats = [
    {
      label: t('pace'),
      value: `${metrics.wordsPerMinute}`,
      unit: t('wpmUnit'),
    },
    {
      label: t('fillers'),
      value: `${metrics.fillerCount}`,
      unit: t('fillersUnit', { rate: metrics.fillerRate }),
    },
    {
      label: t('pauses'),
      value: `${metrics.longPauses}`,
      unit: t('pausesUnit'),
    },
  ];

  return (
    <div className="space-y-6">
      <ResultSectionHeader title={t('title')}>
        <div className="text-right">
          <span className={cn('text-2xl font-bold', getScoreColors(metrics.fluencyScore).text)}>
            {metrics.fluencyScore}
          </span>
          <span className="text-muted-foreground"> {t('scoreLabel')}</span>
        </div>
      </ResultSectionHeader>

      <dl className="grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label}>
            <dt className="text-sm text-muted-foreground">{s.label}</dt>
            <dd className="text-foreground">
              <span className="text-lg font-bold">{s.value}</span> {s.unit}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
