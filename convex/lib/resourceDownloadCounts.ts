import type { GenericDatabaseReader, GenericDatabaseWriter } from 'convex/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';

/**
 * Per-resource download counters, kept in `resourceDownloadCounts` so a
 * download does not write the `resourceFiles` row that the public catalogue
 * query reads (that write re-ran `resourceFiles.list` for every visitor).
 * `resourceFiles.downloads` is the public copy: `syncPublicDownloads` refreshes
 * it hourly. A resource without a counter row yet counts from that copy.
 */

type Resource = Pick<Doc<'resourceFiles'>, '_id' | 'downloads'>;

function counterRow(db: GenericDatabaseReader<DataModel>, resourceId: Id<'resourceFiles'>) {
  return db
    .query('resourceDownloadCounts')
    .withIndex('by_resource', (q) => q.eq('resourceId', resourceId))
    .first();
}

/** The exact download count of each resource, in input order. */
export async function exactDownloads(
  db: GenericDatabaseReader<DataModel>,
  resources: readonly Resource[],
): Promise<number[]> {
  const rows = await Promise.all(resources.map((resource) => counterRow(db, resource._id)));
  return resources.map((resource, index) => rows[index]?.downloads ?? resource.downloads);
}

/** Add one download (`delta` 1) or set the count (`set`), writing only the counter row. */
export async function writeDownloads(
  db: GenericDatabaseWriter<DataModel>,
  resource: Resource,
  change: { delta: number } | { set: number },
): Promise<number> {
  const row = await counterRow(db, resource._id);
  const current = row?.downloads ?? resource.downloads;
  const downloads = Math.max(0, 'set' in change ? change.set : current + change.delta);
  if (row) await db.patch(row._id, { downloads });
  else await db.insert('resourceDownloadCounts', { resourceId: resource._id, downloads });
  return downloads;
}

/** Drop a resource's counter row (the resource is being deleted). */
export async function deleteDownloads(db: GenericDatabaseWriter<DataModel>, resourceId: Id<'resourceFiles'>) {
  const row = await counterRow(db, resourceId);
  if (row) await db.delete(row._id);
}
