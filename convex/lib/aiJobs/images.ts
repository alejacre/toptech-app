import type { MutationCtx } from '../../_generated/server';
import type { Id } from '../../_generated/dataModel';
import { UPLOAD_CLAIM_WINDOW_MS, isResourceFile } from '../uploadGuards';

/** More than a LinkedIn request's screenshots (6) or a scanned CV's page: one request's uploads. */
export const MAX_DISCARDED_IMAGES = 10;

const JOB_STATUSES = ['pending', 'processing', 'completed', 'failed'] as const;

/**
 * Whether one of the user's jobs reads the blob. A job can only reference an
 * upload made before it was created, so only jobs created since the upload are
 * read: at most what the user started within the claim window. `createdAt`
 * is whole milliseconds and `_creationTime` is not, hence the floor.
 */
async function referencedByUserJob(
  ctx: MutationCtx,
  userId: Id<'users'>,
  storageId: Id<'_storage'>,
  uploadedAt: number,
): Promise<boolean> {
  for (const status of JOB_STATUSES) {
    for await (const job of ctx.db
      .query('aiJobs')
      .withIndex('by_user_status_created', (q) =>
        q.eq('userId', userId).eq('status', status).gte('createdAt', Math.floor(uploadedAt)),
      )) {
      if (job.imageStorageIds?.includes(storageId)) return true;
    }
  }
  return false;
}

/**
 * Delete the page images and screenshots a route uploaded for a job that does
 * not reference them: a retry deduplicated to the running job, or a request
 * `aiJobs.create` refused (`aiJobs.discardUnusedImages`). The routes upload
 * before the job is admitted, and retention only sweeps blobs an `aiJobs` row
 * names, so nothing else would delete them.
 *
 * Storage has no owner field, so a blob is deleted only when it is still a
 * fresh upload (inside the claim window, as `requireFreshUpload` proves
 * ownership), backs no public resource and no job of the user reads it. An id
 * that fails any of these is kept, never refused: it is not this request's.
 */
export async function deleteUnusedImages(
  ctx: MutationCtx,
  userId: Id<'users'>,
  storageIds: Id<'_storage'>[],
): Promise<number> {
  const now = Date.now();
  let deleted = 0;
  for (const storageId of new Set(storageIds)) {
    const file = await ctx.db.system.get(storageId);
    if (!file || now - file._creationTime > UPLOAD_CLAIM_WINDOW_MS) continue;
    if (await isResourceFile(ctx, storageId)) continue;
    if (await referencedByUserJob(ctx, userId, storageId, file._creationTime)) continue;
    await ctx.storage.delete(storageId);
    deleted++;
  }
  return deleted;
}
