'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';
import type { LinkedInReviewResponse, BenchmarkLevel, TopPerformerLevel } from '@/lib/types';

type BenchmarksSectionProps = {
  benchmarks: NonNullable<LinkedInReviewResponse['benchmarks']>;
};

type BenchmarkInfo = { labelKey: string; tone: StatusColorKey; width: string };

const INDUSTRY_LABELS: Record<BenchmarkLevel, BenchmarkInfo> = {
  below: { labelKey: 'industryBelowAverage', tone: 'danger', width: '25%' },
  average: { labelKey: 'industryAverage', tone: 'warning', width: '50%' },
  above: { labelKey: 'industryAboveAverage', tone: 'success', width: '75%' },
  top: { labelKey: 'industryTop', tone: 'success', width: '95%' },
};

const PERFORMER_LABELS: Record<TopPerformerLevel, BenchmarkInfo> = {
  far: { labelKey: 'performerFar', tone: 'danger', width: '20%' },
  gaps: { labelKey: 'performerGaps', tone: 'warning', width: '40%' },
  competitive: { labelKey: 'performerCompetitive', tone: 'success', width: '70%' },
  top: { labelKey: 'performerTop', tone: 'success', width: '95%' },
};

function BenchmarkCategory({
  label,
  levelLabel,
  info,
}: {
  label: string;
  levelLabel: string;
  info: BenchmarkInfo;
}): React.ReactNode {
  const colors = STATUS_COLORS[info.tone];
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className={cn('text-sm font-bold', colors.text)}>{levelLabel}</span>
      </div>
      <div className="h-2 bg-secondary rounded-full overflow-hidden">
        <div className={cn('h-full rounded-full transition-all', colors.bg)} style={{ width: info.width }} />
      </div>
    </div>
  );
}

function PointsList({ title, points }: { title: string; points: string[] }): React.ReactNode {
  return (
    <div>
      <h3 className="mb-2 font-bold text-foreground">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-foreground marker:text-muted-foreground">
        {points.map((point, i) => (
          <li key={i}>{point}</li>
        ))}
      </ul>
    </div>
  );
}

export function BenchmarksSection({ benchmarks }: BenchmarksSectionProps): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results');

  const industryInfo = INDUSTRY_LABELS[benchmarks.vsIndustryAverage] ?? INDUSTRY_LABELS.average;
  const performerInfo = PERFORMER_LABELS[benchmarks.vsTopPerformers] ?? PERFORMER_LABELS.gaps;

  return (
    <>
      <div className="mb-8 space-y-4 sm:space-y-6">
        <BenchmarkCategory label={t('vsIndustryAverage')} levelLabel={t(industryInfo.labelKey)} info={industryInfo} />
        <BenchmarkCategory label={t('vsTopPerformers')} levelLabel={t(performerInfo.labelKey)} info={performerInfo} />
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <PointsList title={t('strengthsLabel')} points={benchmarks.strengths} />
        <PointsList title={t('opportunitiesLabel')} points={benchmarks.gaps} />
      </div>
    </>
  );
}
