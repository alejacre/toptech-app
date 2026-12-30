'use client';

import { Fragment, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useConvex } from 'convex/react';
import { ChevronRight } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AdminPanel, AdminPanelSkeleton } from './admin-panel';
import { CampaignLinkBuilder } from './campaign-link-builder';
import { SegmentedControl } from './segmented-control';
import { STATS_WINDOWS } from '@/lib/admin/stats-window';
import type { CampaignLinkPath } from '@/lib/admin/campaign-link';
import {
  sourceLabel,
  summarizeCampaigns,
  type CampaignCounts,
  type CampaignGroup,
  type CampaignStats,
} from '@/lib/admin/campaign-sources';
import { cn } from '@/lib/utils';
import { CountShareCell } from './count-share-cell';
import { useStatsWindow } from './use-stats-window';

/** On the label itself: a table cell's max width is ignored in auto layout. */
const LABEL_WIDTH = 'max-w-28 sm:max-w-64';

type Load = { key: string; stats: CampaignStats } | { key: string; failed: true };

function CountCells({ counts }: { counts: CampaignCounts }) {
  return (
    <>
      <TableCell className="whitespace-nowrap text-right tabular-nums">{counts.signups}</TableCell>
      <CountShareCell value={counts.onboarded} of={counts.signups} />
      <CountShareCell value={counts.paid} of={counts.signups} />
    </>
  );
}

/**
 * Campaigns card of the admin dashboard: signups by first-touch campaign
 * (`acquisition.getStats`) for the chosen period, one row per attributed
 * source expandable into its campaigns, the
 * signups of unknown origin as a last muted row, a total of every signup, and
 * the link maker for `linkPaths` (the landing pages live in this deployment).
 * Shares compare with the row's signups.
 * The query reads every signup in the window, so it runs once per period
 * instead of as a live subscription.
 */
export function CampaignsPanel({ linkPaths }: { linkPaths: readonly CampaignLinkPath[] }) {
  const t = useTranslations('admin.campaigns');
  const convex = useConvex();
  const [days, setDays] = useStatsWindow('campaigns');
  const [retries, setRetries] = useState(0);
  const [load, setLoad] = useState<Load | null>(null);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  const requestKey = `${days}:${retries}`;
  useEffect(() => {
    // A slower answer for an earlier period never replaces the current one.
    let cancelled = false;
    convex.query(api.acquisition.getStats, { days }).then(
      (stats) => !cancelled && setLoad({ key: requestKey, stats }),
      () => !cancelled && setLoad({ key: requestKey, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [convex, days, requestKey]);

  const current = load?.key === requestKey ? load : null;
  const stats = current && 'stats' in current ? current.stats : null;

  const label = (source: string) => {
    const parsed = sourceLabel(source);
    if (parsed.kind === 'unattributed') return t('sourceLabel.unattributed');
    if (parsed.kind === 'noSource') return t('sourceLabel.noSource');
    if (parsed.kind === 'referral') return t('sourceLabel.referral', { host: parsed.value });
    if (parsed.kind === 'adClick') return t('sourceLabel.adClick', { type: parsed.value });
    return parsed.value;
  };
  const campaignName = (group: CampaignGroup) =>
    `${group.campaign ?? t('noCampaign')}${group.medium ? ` (${group.medium})` : ''}`;

  const summary = stats ? summarizeCampaigns(stats) : null;

  return (
    <AdminPanel
      title={t('title')}
      info={t('hint')}
      padded={false}
      actions={
        <SegmentedControl
          aria-label={t('window')}
          value={days}
          onChange={setDays}
          options={STATS_WINDOWS.map((value) => ({ value, label: t('days', { count: value }) }))}
        />
      }
    >
      {current === null ? (
        <AdminPanelSkeleton label={t('loading')} />
      ) : summary === null ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-4 py-6">
          <p className="text-sm text-destructive">{t('error')}</p>
          <Button variant="outline" size="sm" onClick={() => setRetries((count) => count + 1)}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <>
          {summary.totals.signups === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <Table aria-label={t('title')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('source')}</TableHead>
                  <TableHead className="text-right">{t('signups')}</TableHead>
                  <TableHead className="text-right">{t('onboarded')}</TableHead>
                  <TableHead className="text-right">{t('paid')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.rows.map((row, index) => {
                  const expanded = row.expandable && (toggled[row.source] ?? index === 0);
                  return (
                    <Fragment key={row.source}>
                      <TableRow className="text-foreground">
                        <TableCell>
                          {row.expandable ? (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={() => setToggled((state) => ({ ...state, [row.source]: !expanded }))}
                              className={cn(
                                'flex items-center gap-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                LABEL_WIDTH,
                              )}
                            >
                              <ChevronRight
                                aria-hidden="true"
                                className={cn(
                                  'size-4 shrink-0 text-muted-foreground transition-transform',
                                  expanded && 'rotate-90',
                                )}
                              />
                              <span className="truncate">{label(row.source)}</span>
                            </button>
                          ) : (
                            <span className={cn('block truncate pl-5', LABEL_WIDTH)}>{label(row.source)}</span>
                          )}
                        </TableCell>
                        <CountCells counts={row} />
                      </TableRow>
                      {expanded &&
                        row.campaigns.map((group) => (
                          <TableRow
                            key={JSON.stringify([group.medium, group.campaign])}
                            className="text-muted-foreground"
                          >
                            <TableCell>
                              {/* Indent inside the capped width so a campaign row is never wider than its source row. */}
                              <span className={cn('block truncate pl-7 sm:pl-6', LABEL_WIDTH)}>
                                {campaignName(group)}
                              </span>
                            </TableCell>
                            <CountCells counts={group} />
                          </TableRow>
                        ))}
                    </Fragment>
                  );
                })}
                {summary.unattributed && (
                  // Last and muted: a catch-all, not a source to compare with the others.
                  <TableRow className="text-muted-foreground">
                    <TableCell>
                      <span className={cn('block truncate pl-5', LABEL_WIDTH)}>{t('sourceLabel.unattributed')}</span>
                    </TableCell>
                    <CountCells counts={summary.unattributed} />
                  </TableRow>
                )}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>
                    <span className="block pl-5 font-bold">{t('total')}</span>
                  </TableCell>
                  <CountCells counts={summary.totals} />
                </TableRow>
              </TableFooter>
            </Table>
          )}
          {stats?.truncated && (
            <p role="note" className="border-t border-border px-4 py-2 text-xs text-destructive">
              {t('truncated')}
            </p>
          )}
        </>
      )}
      <CampaignLinkBuilder paths={linkPaths} />
    </AdminPanel>
  );
}
