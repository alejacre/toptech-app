import { v, type VLiteral } from 'convex/values';
import { internalMutation } from './_generated/server';
import { applyFeatureRowEffects, FEATURE_ROW_TABLES, type FeatureRowTable } from './lib/featureRows';

const tableValidator = v.union(
  ...(FEATURE_ROW_TABLES.map((table) => v.literal(table)) as [
    VLiteral<FeatureRowTable>,
    ...VLiteral<FeatureRowTable>[],
  ]),
);

/** Counts, first-use badge and milestone of one inserted feature row (`afterFeatureRowInserted`). */
export const apply = internalMutation({
  args: { table: tableValidator, userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { table, userId }) => {
    await applyFeatureRowEffects(ctx, table, userId);
    return null;
  },
});
