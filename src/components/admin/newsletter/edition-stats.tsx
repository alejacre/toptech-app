'use client';

import { useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { AdminPanel } from '@/components/admin/admin-panel';
import { Figures } from '@/components/admin/figures';

interface EditionStatsProps {
  editionIds: Id<'newsletterEditions'>[];
}

/** Unique opens, clicks, bounces and complaints per edition, from the Resend webhook. */
export function EditionStats({ editionIds }: EditionStatsProps): React.ReactNode {
  const t = useTranslations('admin.newsletter.plain.stats');
  const stats = useQuery(api.newsletterCampaign.getEditionStats, { ids: editionIds });

  return (
    <AdminPanel title={t('title')}>
      {stats === undefined ? (
        <div
          role="status"
          aria-label={t('loading')}
          className="h-11 animate-pulse rounded-md bg-muted/60 motion-reduce:animate-none"
        />
      ) : (
        stats.map((row) => (
          <Figures
            key={row.id}
            aria-label={t('title')}
            items={[
              { label: t('delivered'), value: row.delivered, note: t('ofAccepted', { count: row.accepted }) },
              { label: t('opens'), value: row.uniqueOpens, note: `${row.openRate} %` },
              { label: t('clicks'), value: row.uniqueClicks, note: `${row.clickRate} %` },
              { label: t('bounces'), value: row.bounces, note: t('hardBounces', { count: row.hardBounces }) },
              { label: t('complaints'), value: row.complaints },
            ]}
          />
        ))
      )}
    </AdminPanel>
  );
}
