'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import { STATS_WINDOWS } from '@/lib/admin/stats-window';
import { AdminPanel, AdminPanelSkeleton } from './admin-panel';
import { SegmentedControl } from './segmented-control';
import { useStatsWindow } from './use-stats-window';

/** Feature ids with a label under admin.common.features; unknown ids render raw. */
const KNOWN_FEATURES = new Set([
  'cvRoast',
  'salary',
  'linkedin',
  'mockInterview',
  'coverLetter',
  'resumeBuilder',
  'jobFit',
]);

type FunnelStat = {
  feature: string;
  started: number;
  completed: number;
  errors: number;
  conversionRate: number;
};

/** Started vs completed runs per tool for the chosen period (7, 30 or 90 days). */
export function FunnelChart() {
  const t = useTranslations('admin.charts.funnel');
  const tCommon = useTranslations('admin.common');
  const [days, setDays] = useStatsWindow('funnel');
  const stats = useQuery(api.featureEvents.getFunnelStats, { days });

  const period = (
    <SegmentedControl
      aria-label={t('window')}
      value={days}
      onChange={setDays}
      options={STATS_WINDOWS.map((value) => ({ value, label: t('days', { count: value }) }))}
    />
  );

  if (!stats) {
    return (
      <AdminPanel title={t('title')} actions={period} padded={false}>
        <AdminPanelSkeleton label={t('loading')} />
      </AdminPanel>
    );
  }

  const activeStats = stats
    .filter((s: FunnelStat) => s.started > 0)
    .sort((a: FunnelStat, b: FunnelStat) => b.started - a.started);

  return (
    <AdminPanel title={t('title')} actions={period}>
      {activeStats.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        // Phones: name and figures on one line, the bar under them. From sm: one row per tool.
        <ul className="space-y-3">
          {activeStats.map((s: FunnelStat) => (
            <li
              key={s.feature}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[7rem_minmax(0,1fr)_8rem]"
            >
              <span className="truncate text-sm text-muted-foreground">
                {KNOWN_FEATURES.has(s.feature) ? tCommon(`features.${s.feature}`) : s.feature}
              </span>
              <div className="col-span-2 row-start-2 h-2 bg-muted sm:col-span-1 sm:col-start-2 sm:row-start-1">
                <div className="h-full bg-accent" style={{ width: `${s.conversionRate}%` }} />
              </div>
              <span className="flex items-baseline justify-end gap-2 text-xs tabular-nums sm:col-start-3 sm:justify-start">
                <span className="text-foreground">
                  {s.completed}/{s.started} ({s.conversionRate}%)
                </span>
                {s.errors > 0 && <span className="text-destructive">{t('errors', { count: s.errors })}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </AdminPanel>
  );
}
