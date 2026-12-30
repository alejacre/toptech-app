import type { MutationCtx } from '../_generated/server';
import type { Id, TableNames } from '../_generated/dataModel';
import { countKey, factsOf, isCountedRow, type CountedTable } from './tables';

/** Adjust one counter by `delta`; a missing counter is only created by a positive delta. */
export async function adjustCount(ctx: Pick<MutationCtx, 'db'>, key: string, delta: number): Promise<void> {
  const existing = await ctx.db
    .query('tableCounts')
    .withIndex('by_tableName', (q) => q.eq('tableName', key))
    .first();

  if (existing) {
    await ctx.db.patch(existing._id, {
      count: Math.max(0, existing.count + delta),
      updatedAt: Date.now(),
    });
  } else if (delta > 0) {
    await ctx.db.insert('tableCounts', { tableName: key, count: delta, updatedAt: Date.now() });
  }
}

/** Count one row more (or fewer) in its table's total and, with `userId`, in that owner's. */
export async function countRow(
  ctx: Pick<MutationCtx, 'db'>,
  table: CountedTable,
  delta: 1 | -1,
  userId?: Id<'users'>,
): Promise<void> {
  await adjustCount(ctx, countKey(table), delta);
  if (userId) await adjustCount(ctx, countKey(table, userId), delta);
}

/** Subtract each owner's total from its `countKey(key, owner)` counter. */
async function subtractPerOwner(
  ctx: Pick<MutationCtx, 'db'>,
  key: string,
  rows: ReadonlyArray<Record<string, unknown>>,
  amountOf: (row: Record<string, unknown>) => number,
): Promise<void> {
  const perOwner = new Map<string, number>();
  for (const row of rows) {
    const owner = String(row.userId);
    perOwner.set(owner, (perOwner.get(owner) ?? 0) + amountOf(row));
  }
  for (const [owner, amount] of perOwner) {
    if (amount > 0) await adjustCount(ctx, countKey(key, owner), -amount);
  }
}

/**
 * Take deleted rows out of their table's counters and running sums
 * (`lib/tables.ts` says which tables keep them and how). Rows of other tables
 * change nothing.
 */
export async function decrementCounts(
  ctx: Pick<MutationCtx, 'db'>,
  table: TableNames,
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<void> {
  const { counted, summed } = factsOf(table);
  if (summed) await subtractPerOwner(ctx, summed.key, rows, summed.valueOf);
  if (!counted) return;
  const deleted = rows.filter((row) => isCountedRow(table as CountedTable, row));
  if (deleted.length === 0) return;
  await adjustCount(ctx, countKey(table), -deleted.length);
  if (counted.scope !== 'perUser') return;
  await subtractPerOwner(ctx, table, deleted, () => 1);
}
