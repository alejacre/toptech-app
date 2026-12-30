'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import { MiniBarChart, TOOL_SERIES_COLORS, TOOL_SERIES_KEYS, TrendBadge } from '@/components/admin/charts';
import { FunnelChart } from '@/components/admin/funnel-chart';
import { CampaignsPanel } from '@/components/admin/campaigns-panel';
import { AsrQualitySection } from '@/components/admin/asr-quality-section';
import { AdminPageHeader } from '@/components/admin/admin-page-header';
import { AdminPanel } from '@/components/admin/admin-panel';
import { Figures } from '@/components/admin/figures';
import type { CampaignLinkPath } from '@/lib/admin/campaign-link';

const SKELETON_CLASSES = 'animate-pulse rounded-lg motion-reduce:animate-none';

/** The admin dashboard; `campaignLinkPaths` are the landing pages live in this deployment, read on the server. */
export function AdminDashboard({ campaignLinkPaths }: { campaignLinkPaths: readonly CampaignLinkPath[] }) {
  const tNav = useTranslations('adminNavigation');
  const t = useTranslations('admin.dashboard');
  const tCharts = useTranslations('admin.charts');

  const stats = useQuery(api.admin.getDetailedStats);
  const analytics = useQuery(api.admin.getAnalytics);
  const days = analytics?.dailyData ?? [];

  return (
    <>
      <AdminPageHeader title={tNav('sections.dashboard')} />

      <div className="space-y-6">
        {stats === undefined || analytics === undefined ? (
          // Same shape as the loaded page: two figures, then the activity panel.
          <div role="status" aria-label={t('loadingStats')} className="space-y-6">
            <div aria-hidden="true" className={`h-11 w-56 bg-muted ${SKELETON_CLASSES}`} />
            <div aria-hidden="true" className={`h-72 border border-border bg-card ${SKELETON_CLASSES}`} />
          </div>
        ) : (
          <>
            <Figures
              aria-label={t('totals')}
              items={[
                { label: tNav('tabs.users'), value: stats.counts.users, href: '/admin/users' },
                { label: t('subscribers'), value: stats.counts.newsletterSubscribers, href: '/admin/newsletter' },
              ]}
            />

            <AdminPanel title={t('activity.title')} info={t('activity.info')}>
              <Figures
                aria-label={t('activity.weekLabel')}
                items={[
                  {
                    label: t('activity.newUsers'),
                    value: analytics.weekOverWeek.users.current,
                    note: <TrendBadge change={analytics.weekOverWeek.users.change} />,
                  },
                  ...TOOL_SERIES_KEYS.map((key) => ({
                    label: tCharts(`tools.${key}`),
                    value: analytics.weekOverWeek[key].current,
                    note: <TrendBadge change={analytics.weekOverWeek[key].change} />,
                    swatch: TOOL_SERIES_COLORS[key],
                  })),
                ]}
              />
              {days.some((day) => TOOL_SERIES_KEYS.some((key) => day[key] > 0)) ? (
                <div className="mt-6">
                  <MiniBarChart data={days} />
                </div>
              ) : (
                <p className="mt-6 text-sm text-muted-foreground">{t('activity.empty')}</p>
              )}
            </AdminPanel>
          </>
        )}

        <FunnelChart />
        <CampaignsPanel linkPaths={campaignLinkPaths} />
        <AsrQualitySection />
      </div>
    </>
  );
}
