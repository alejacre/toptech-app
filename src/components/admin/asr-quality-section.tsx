'use client';

import { useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery, useConvex } from 'convex/react';
import { Play } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { getIntlLocale } from '@/lib/utils/locale';
import { AdminPanel, AdminPanelSkeleton } from './admin-panel';
import { Figures } from './figures';

/**
 * Voice transcription quality panel (#3): a row with the voice pipeline's latency
 * p50/p99, fallback rate (with the session split) and the mean WER of the
 * offline eval over the fixed sample dataset, runnable on demand; the
 * per-sample results open on demand.
 */
export function AsrQualitySection() {
  const t = useTranslations('admin.asr');
  const tCommon = useTranslations('admin.common');
  const locale = useLocale();
  const stats = useQuery(api.admin.getAsrStats);
  const evalResults = useQuery(api.asrEvalQueries.getEvalResults);
  const convex = useConvex();
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const { fmtMs, fmtWer } = useMemo(() => {
    const intlLocale = getIntlLocale(locale);
    const ms = new Intl.NumberFormat(intlLocale, { style: 'unit', unit: 'millisecond', unitDisplay: 'short' });
    const pct = new Intl.NumberFormat(intlLocale, {
      style: 'percent',
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    return {
      fmtMs: (value: number | null | undefined) => (value == null ? '—' : ms.format(value)),
      fmtWer: (value: number | null | undefined) => (value == null ? '—' : pct.format(value)),
    };
  }, [locale]);

  const handleRunEval = async () => {
    setRunning(true);
    setRunError(null);
    try {
      await convex.action(api.asrEval.runAsrEval, {});
    } catch (err) {
      setRunError(err instanceof Error ? err.message : t('evalFailed'));
    } finally {
      setRunning(false);
    }
  };

  // A latency, a rate or an error over nothing measured says nothing, so each figure waits for its first data.
  const figures = [
    ...(stats && stats.whisperSessions > 0
      ? [
          { value: fmtMs(stats.latencyMs.p50), label: t('latencyP50') },
          { value: fmtMs(stats.latencyMs.p99), label: t('latencyP99') },
        ]
      : []),
    ...(stats && stats.voiceSessions > 0
      ? [
          {
            value: `${stats.fallbackRatePct}%`,
            label: t('fallback'),
            note: t('voiceSessions', { count: stats.voiceSessions }),
          },
        ]
      : []),
    ...(evalResults && evalResults.meanWer !== null
      ? [
          {
            value: fmtWer(evalResults.meanWer),
            label: t('meanWer'),
            note: t('samples', { evaluated: evalResults.evaluatedCount, total: evalResults.sampleCount }),
          },
        ]
      : []),
  ];

  return (
    <AdminPanel
      title={t('title')}
      padded={false}
      actions={
        <Button onClick={handleRunEval} disabled={running} variant="outline" size="sm">
          <Play aria-hidden="true" />
          {running ? t('running') : t('runEval')}
        </Button>
      }
    >
      {stats === undefined ? (
        <AdminPanelSkeleton label={tCommon('loading')} />
      ) : figures.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <Figures aria-label={t('title')} className="p-4" items={figures} />
      )}

      {runError && <p className="border-t border-border px-4 py-2 text-xs text-destructive">{runError}</p>}

      {evalResults && evalResults.samples.length === 0 && (
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('noSamples')}</p>
      )}
      {evalResults && evalResults.samples.length > 0 && (
        <details className="border-t border-border">
          <summary className="cursor-pointer px-4 py-2 text-xs text-accent-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t('showSamples')}
          </summary>
          <ul className="space-y-1 px-4 pb-3">
            {evalResults.samples.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0 truncate text-foreground">
                  {s.label} <span className="text-muted-foreground">({s.locale})</span>
                </span>
                <span className="flex shrink-0 items-center gap-3 tabular-nums">
                  {s.error ? (
                    <span className="text-destructive">{tCommon('error')}</span>
                  ) : (
                    <>
                      <span className="text-muted-foreground">{fmtMs(s.latencyMs)}</span>
                      <span className="font-bold text-foreground">{fmtWer(s.wer)}</span>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </AdminPanel>
  );
}
