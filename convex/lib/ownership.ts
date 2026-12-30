import { ConvexError } from 'convex/values';
import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/** Tables whose rows belong to one user through `userId`. */
export type OwnedTable = {
  [T in TableNames]: Doc<T> extends { userId: Id<'users'> } ? T : never;
}[TableNames];

type DbCtx = Pick<QueryCtx, 'db'>;

/** The row when it exists and belongs to `userId`; null otherwise (a missing id included). */
export async function getOwned<T extends OwnedTable>(
  ctx: DbCtx,
  table: T,
  id: Id<T> | null | undefined,
  userId: Id<'users'>,
): Promise<Doc<T> | null> {
  if (!id) return null;
  const row = (await ctx.db.get(id)) as (Doc<T> & { userId: Id<'users'> }) | null;
  // `get` takes any table's id: check the table too, so a foreign id cannot pass.
  if (!row || ctx.db.normalizeId(table, id) === null || row.userId !== userId) return null;
  return row;
}

/**
 * The caller's row, or a `ConvexError(message)` that does not tell a missing
 * row from someone else's.
 */
export async function requireOwned<T extends OwnedTable>(
  ctx: DbCtx,
  table: T,
  id: Id<T> | null | undefined,
  userId: Id<'users'>,
  message = 'Not found',
): Promise<Doc<T>> {
  const row = await getOwned(ctx, table, id, userId);
  if (!row) throw new ConvexError(message);
  return row;
}

/** An optional link to the caller's application: absent passes, anyone else's fails. */
export async function requireOwnedJobApplication(
  ctx: DbCtx,
  userId: Id<'users'>,
  jobApplicationId: Id<'jobApplications'> | undefined,
): Promise<void> {
  if (!jobApplicationId) return;
  await requireOwned(ctx, 'jobApplications', jobApplicationId, userId, 'Job application not found');
}

export async function requireOwnedAiJob(
  ctx: DbCtx,
  userId: Id<'users'>,
  aiJobId: Id<'aiJobs'> | undefined,
  expectedType: string,
): Promise<void> {
  if (!aiJobId) return;
  const job = await getOwned(ctx, 'aiJobs', aiJobId, userId);
  if (!job || job.type !== expectedType) throw new ConvexError('AI job not found');
}

export async function requireOwnedCvRoast(ctx: DbCtx, userId: Id<'users'>, roastId: Id<'cvRoasts'>): Promise<void> {
  await requireOwned(ctx, 'cvRoasts', roastId, userId, 'CV analysis not found');
}
