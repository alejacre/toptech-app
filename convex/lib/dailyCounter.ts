import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { DAY_MS } from './time';
import { utcDay } from './utils';

/**
 * Anonymous per-day counters: one row per UTC day and key, bumped in the
 * mutation where the counted thing happens. Each table names the index whose
 * fields after `day` are the key.
 */
const COUNTER_TABLES = {
  funnelDailyCounts: { index: 'by_day_step', key: ['step'] },
  featureEventDailyCounts: { index: 'by_key', key: ['feature', 'event'] },
  diagnosticFunnelDailyCounts: { index: 'by_key', key: ['step', 'form', 'source'] },
} as const;

type CounterTable = keyof typeof COUNTER_TABLES;
type CounterKey<T extends CounterTable> = Pick<Doc<T>, (typeof COUNTER_TABLES)[T]['key'][number] & keyof Doc<T>>;

type IndexRange = { eq(field: string, value: unknown): IndexRange };
type CounterQuery = {
  withIndex(
    index: string,
    range: (q: IndexRange) => IndexRange,
  ): { first(): Promise<{ _id: never; count: number } | null> };
};

/** Add one to today's (or `at`'s) counter for `key`. */
export async function bumpDailyCounter<T extends CounterTable>(
  ctx: Pick<MutationCtx, 'db'>,
  table: T,
  key: CounterKey<T>,
  at = Date.now(),
): Promise<void> {
  const day = utcDay(at);
  const { index, key: fields } = COUNTER_TABLES[table];
  const values = key as Record<string, unknown>;
  const row = await (ctx.db.query(table) as unknown as CounterQuery)
    .withIndex(index, (q) => fields.reduce((range, field) => range.eq(field, values[field]), q.eq('day', day)))
    .first();
  if (row) await ctx.db.patch(row._id, { count: row.count + 1 });
  else await ctx.db.insert(table, { ...key, day, count: 1 } as never);
}

/**
 * The last `days` UTC days, today included, clamped to 1..`maxDays`: the
 * window, its first day key and that day's midnight.
 */
export function dayWindow(days: number, maxDays: number, now = Date.now()) {
  const window = Math.min(Math.max(1, Math.floor(days)), maxDays);
  const sinceDay = utcDay(now - (window - 1) * DAY_MS);
  return { window, sinceDay, sinceMs: Date.parse(`${sinceDay}T00:00:00.000Z`) };
}
