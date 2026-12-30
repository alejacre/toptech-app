import type { MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';

/** Deletes a stored file; a file already gone is not an error. */
export async function deleteFileIfPresent(ctx: MutationCtx, storageId: Id<'_storage'>): Promise<void> {
  if (await ctx.db.system.get(storageId)) await ctx.storage.delete(storageId);
}
