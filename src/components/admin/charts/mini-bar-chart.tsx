'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { TOOL_SERIES_COLORS, TOOL_SERIES_KEYS, type ToolSeriesKey } from './tool-series';

type DailyData = { date: string } & Record<ToolSeriesKey, number>;

interface MiniBarChartProps {
  data: DailyData[];
}

/** Daily tool uses as stacked square bars; hovering a day lists its numbers. */
export function MiniBarChart({ data }: MiniBarChartProps) {
  const t = useTranslations('admin.charts');
  const totalOf = (day: DailyData) => TOOL_SERIES_KEYS.reduce((sum, key) => sum + day[key], 0);
  const maxValue = Math.max(...data.map(totalOf), 1);
  const middle = Math.floor(data.length / 2);

  return (
    <div>
      <ul className="flex h-32 items-end gap-1 border-b border-border">
        {data.map((day, index) => {
          const total = totalOf(day);
          return (
            <li key={day.date} className="group relative flex h-full min-w-0 flex-1 flex-col-reverse hover:bg-muted/60">
              {/* A single use still shows: a bar is never under 4% of the height. */}
              {total > 0 && (
                <div className="flex flex-col-reverse" style={{ height: `${Math.max((total / maxValue) * 100, 4)}%` }}>
                  {TOOL_SERIES_KEYS.map(
                    (key) =>
                      day[key] > 0 && (
                        <div
                          key={key}
                          className={TOOL_SERIES_COLORS[key]}
                          style={{ height: `${(day[key] / total) * 100}%` }}
                        />
                      ),
                  )}
                </div>
              )}

              {/* Opens towards the middle, so the first and last days never widen the page. */}
              <dl
                className={cn(
                  'pointer-events-none absolute bottom-full z-10 mb-1 grid grid-cols-[auto_auto] gap-x-3 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-2xs text-background opacity-0 transition-opacity group-hover:opacity-100',
                  index < middle ? 'left-0' : 'right-0',
                )}
              >
                <dt className="sr-only">{t('date')}</dt>
                <dd className="col-span-2">{day.date}</dd>
                {TOOL_SERIES_KEYS.map((key) => (
                  <div key={key} className="contents">
                    <dt>{t(`tools.${key}`)}</dt>
                    <dd className="text-right tabular-nums">{day[key]}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex justify-between text-2xs text-muted-foreground" aria-hidden="true">
        <span>{data[0]?.date}</span>
        <span>{data[middle]?.date}</span>
        <span>{data[data.length - 1]?.date}</span>
      </div>
    </div>
  );
}
