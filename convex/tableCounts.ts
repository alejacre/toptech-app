import { internalMutation } from './_generated/server';
import { v } from 'convex/values';
import type { MutationCtx } from './_generated/server';
import type { VLiteral } from 'convex/values';
import { COUNTED_TABLES, countKey, factsOf, isCountedRow, perUserCountPrefix, type CountedTable } from './lib/tables';

const reconciledTableValidator = v.union(
  ...(COUNTED_TABLES.map((table) => v.literal(table)) as [VLiteral<CountedTable>, ...VLiteral<CountedTable>[]]),
);

async function buildExpectedCounts(ctx: MutationCtx, tableName: CountedTable): Promise<Map<string, number>> {
  const rows = (await ctx.db.query(tableName).collect()).filter((row) => isCountedRow(tableName, row));
  const expected = new Map<string, number>([[countKey(tableName), rows.length]]);
  if (factsOf(tableName).counted?.scope === 'perUser') {
    for (const row of rows as Array<{ userId: string }>) {
      const key = countKey(tableName, row.userId);
      expected.set(key, (expected.get(key) ?? 0) + 1);
    }
  }
  return expected;
}

/**
 * Rebuild one denormalized counter family from canonical rows. Defaults to a
 * read-only comparison and never touches user-owned records.
 */
export const reconcile = internalMutation({
  args: {
    tableName: reconciledTableValidator,
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { tableName, dryRun = true }) => {
    const expected = await buildExpectedCounts(ctx, tableName);
    const prefix = perUserCountPrefix(tableName);
    const existingRecords = (await ctx.db.query('tableCounts').collect()).filter(
      (record) => record.tableName === tableName || record.tableName.startsWith(prefix),
    );
    const existingByKey = new Map<string, typeof existingRecords>();
    for (const record of existingRecords) {
      const records = existingByKey.get(record.tableName) ?? [];
      records.push(record);
      existingByKey.set(record.tableName, records);
    }

    let changedKeys = 0;
    let insertedKeys = 0;
    let patchedKeys = 0;
    let staleRecords = 0;
    let duplicateRecords = 0;

    for (const [key, expectedCount] of expected) {
      const records = existingByKey.get(key) ?? [];
      const [primary, ...duplicates] = records;
      duplicateRecords += duplicates.length;
      if (!primary) {
        changedKeys++;
        insertedKeys++;
        if (!dryRun) {
          await ctx.db.insert('tableCounts', {
            tableName: key,
            count: expectedCount,
            updatedAt: Date.now(),
          });
        }
      } else if (primary.count !== expectedCount) {
        changedKeys++;
        patchedKeys++;
        if (!dryRun) {
          await ctx.db.patch(primary._id, {
            count: expectedCount,
            updatedAt: Date.now(),
          });
        }
      }
      if (!dryRun) {
        for (const duplicate of duplicates) await ctx.db.delete(duplicate._id);
      }
      existingByKey.delete(key);
    }

    for (const records of existingByKey.values()) {
      staleRecords += records.length;
      if (!dryRun) {
        for (const record of records) await ctx.db.delete(record._id);
      }
    }

    return {
      tableName,
      dryRun,
      canonicalRows: expected.get(tableName) ?? 0,
      expectedKeys: expected.size,
      existingRecords: existingRecords.length,
      changedKeys,
      insertedKeys,
      patchedKeys,
      duplicateRecords,
      staleRecords,
    };
  },
});
