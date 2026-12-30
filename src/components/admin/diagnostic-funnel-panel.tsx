'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useConvex } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AdminPanel, AdminPanelSkeleton } from './admin-panel';
import { SegmentedControl } from './segmented-control';
import { STATS_WINDOWS } from '@/lib/admin/stats-window';
import { CountShareCell } from './count-share-cell';
import { useStatsWindow } from './use-stats-window';
import { useDiagnosticSourceLabel } from './use-diagnostic-source-label';

type Stage = { started: number; completed: number; leads: number; paid: number };
type Funnel = FunctionReturnType<typeof api.diagnosticFunnel.get>;
type Load = { key: string; funnel: Funnel } | { key: string; failed: true };

function StageCells({ stage }: { stage: Stage }) {
  return (
    <>
      <TableCell className="text-right tabular-nums">{stage.started}</TableCell>
      <CountShareCell value={stage.completed} of={stage.started} />
      <CountShareCell value={stage.leads} of={stage.completed} />
      <CountShareCell value={stage.paid} of={stage.leads} />
    </>
  );
}

/**
 * Career diagnostic funnel by traffic source: started → completed → lead →
 * paid, each with the conversion from the stage before. The query reads the
 * window's counters and leads (with a billing lookup per email), so like the
 * campaigns panel it runs once per period instead of as a live subscription.
 */
export function DiagnosticFunnelPanel() {
  const t = useTranslations('admin.diagnosticLeads');
  const label = useDiagnosticSourceLabel();
  const convex = useConvex();
  const [days, setDays] = useStatsWindow('days');
  const [retries, setRetries] = useState(0);
  const [load, setLoad] = useState<Load | null>(null);

  const requestKey = `${days}:${retries}`;
  useEffect(() => {
    // A slower answer for an earlier period never replaces the current one.
    let cancelled = false;
    convex.query(api.diagnosticFunnel.get, { days }).then(
      (funnel) => !cancelled && setLoad({ key: requestKey, funnel }),
      () => !cancelled && setLoad({ key: requestKey, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [convex, days, requestKey]);

  const current = load?.key === requestKey ? load : null;
  const funnel = current && 'funnel' in current ? current.funnel : null;

  return (
    <AdminPanel
      title={t('funnel.title')}
      info={t('funnel.hint')}
      padded={false}
      className="mb-6"
      actions={
        <SegmentedControl
          aria-label={t('funnel.window')}
          value={days}
          onChange={setDays}
          options={STATS_WINDOWS.map((value) => ({ value, label: t('funnel.days', { count: value }) }))}
        />
      }
    >
      {current === null ? (
        <AdminPanelSkeleton label={t('loading')} />
      ) : funnel === null ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-4 py-6">
          <p className="text-sm text-destructive">{t('funnel.error')}</p>
          <Button variant="outline" size="sm" onClick={() => setRetries((count) => count + 1)}>
            {t('funnel.retry')}
          </Button>
        </div>
      ) : (
        <>
          {funnel.sources.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t('funnel.empty')}</p>
          ) : (
            <Table aria-label={t('funnel.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('funnel.source')}</TableHead>
                  <TableHead className="text-right">{t('funnel.started')}</TableHead>
                  <TableHead className="text-right">{t('funnel.completed')}</TableHead>
                  <TableHead className="text-right">{t('funnel.leads')}</TableHead>
                  <TableHead className="text-right">{t('funnel.paid')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {funnel.sources.map((row) => (
                  <TableRow key={row.source} className="text-foreground">
                    <TableCell>
                      {/* On the label itself: a table cell's max width is ignored in auto layout. */}
                      <span className="block max-w-24 truncate sm:max-w-48">{label(row.source)}</span>
                    </TableCell>
                    <StageCells stage={row} />
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-bold">{t('funnel.total')}</TableCell>
                  <StageCells stage={funnel.totals} />
                </TableRow>
              </TableFooter>
            </Table>
          )}
          {funnel.truncated && (
            <p role="note" className="border-t border-border px-4 py-2 text-xs text-destructive">
              {t('funnel.truncated')}
            </p>
          )}
        </>
      )}
    </AdminPanel>
  );
}
