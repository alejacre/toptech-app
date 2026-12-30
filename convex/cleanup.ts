import { internalAction, internalMutation, internalQuery } from './_generated/server';
import type { ActionCtx, MutationCtx, QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { v, type Infer, type VLiteral } from 'convex/values';
import { STORAGE_TABLES, batchSizeOf, storageIdsIn, type StorageTable } from './lib/tables';
import { readSetting, type SettingKey } from './lib/settingsRegistry';
import { DAY_MS } from './lib/time';
import { RECORDED_AUDIO_RETENTION_MS, isAudioAnswerType, isResourceFile } from './lib/uploadGuards';

/**
 * Minimum age before an orphaned file is eligible for deletion. Guards against
 * a race where a file has just been uploaded to _storage but the referencing
 * record has not been written yet (e.g. a CV upload mid-flight).
 */
const MIN_ORPHAN_AGE_MS = DAY_MS;

const STORAGE_PAGE_SIZE = 200;
const DEFAULT_REFERENCE_PAGE_SIZE = 100;

const MAX_REVIEWED_FILES = 50;
const MAX_CANDIDATE_MANIFEST_FILES = 50;

/** A blob an operator reviewed for deletion, pinned by its exact metadata. */
const reviewedFileFields = { storageId: v.id('_storage'), size: v.number(), sha256: v.string() };
const reviewedUniqueStorageFileValidator = v.object(reviewedFileFields);
/** A duplicate-backed one also names the referenced exact copy that stays. */
const reviewedStorageFileValidator = v.object({ ...reviewedFileFields, retainedStorageId: v.id('_storage') });

const UNIQUE_ORPHAN_DELETION_CONFIRMATION = 'DELETE_REVIEWED_UNIQUE_ORPHANS';

const storageReferenceSourceValidator = v.union(
  ...(STORAGE_TABLES.map((table) => v.literal(table)) as [VLiteral<StorageTable>, ...VLiteral<StorageTable>[]]),
);

interface ReferencePage {
  continueCursor: string;
  isDone: boolean;
  scannedRows: number;
  storageIds: Id<'_storage'>[];
}

interface ReferenceSnapshot {
  usedFileIds: Set<string>;
  referencedBySource: Record<StorageTable, Set<string>>;
  referencePagesBySource: Record<StorageTable, number>;
  referenceRowsBySource: Record<StorageTable, number>;
}

type ReviewedStorageFile = Infer<typeof reviewedStorageFileValidator>;
type ReviewedUniqueStorageFile = Infer<typeof reviewedUniqueStorageFileValidator>;

interface StorageFileSnapshot {
  storageId: Id<'_storage'>;
  creationTime: number;
  size: number;
  sha256: string;
  contentType?: string;
}

interface StorageSnapshot {
  scannedFiles: number;
  existingFileIds: Set<string>;
  filesById: Map<string, StorageFileSnapshot>;
  candidateFiles: StorageFileSnapshot[];
}

interface CleanupAuditResult {
  dryRun: boolean;
  scannedFiles: number;
  referencedFiles: number;
  missingReferencedFiles: number;
  missingReferencesBySource: Record<StorageTable, number>;
  candidateFiles: number;
  reviewedCandidateFiles: number;
  unreviewedCandidateFiles: number;
  deletedFiles: number;
  referencePagesBySource: Record<StorageTable, number>;
  referenceRowsBySource: Record<StorageTable, number>;
  candidateManifest?: StorageFileSnapshot[];
  candidateManifestTruncated?: boolean;
}

function emptySourceRecord<T>(factory: () => T): Record<StorageTable, T> {
  return Object.fromEntries(STORAGE_TABLES.map((source) => [source, factory()])) as Record<StorageTable, T>;
}

function sameStringSet(left: Set<string>, right: Set<string>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}

/**
 * Read one bounded page of a table that can reference Convex storage.
 *
 * This query deliberately returns only storage IDs and aggregate pagination
 * metadata. Large AI prompts/results never leave this transaction.
 */
export const collectStorageReferencesPage = internalQuery({
  args: {
    source: storageReferenceSourceValidator,
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { source, cursor }): Promise<ReferencePage> => {
    const page = await ctx.db
      .query(source)
      .paginate({ cursor: cursor ?? null, numItems: batchSizeOf(source, DEFAULT_REFERENCE_PAGE_SIZE) });
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      scannedRows: page.page.length,
      storageIds: page.page.flatMap((row) => storageIdsIn(source, row)),
    };
  },
});

/** Read one bounded page of the storage system table. */
export const collectStorageFilesPage = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.system.query('_storage').paginate({
      cursor: cursor ?? null,
      numItems: STORAGE_PAGE_SIZE,
    });
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      files: page.page.map((file) => ({
        storageId: file._id,
        creationTime: file._creationTime,
        size: file.size,
        sha256: file.sha256,
        contentType: file.contentType,
      })),
    };
  },
});

/**
 * Delete one reviewed set atomically after re-checking every target and its
 * retained exact duplicate in the mutation that performs the actual write.
 */
export const deleteStorageCandidates = internalMutation({
  args: {
    reviewedFiles: v.array(reviewedStorageFileValidator),
    reviewedUniqueFiles: v.optional(v.array(reviewedUniqueStorageFileValidator)),
    confirmUniqueOrphanDeletion: v.optional(v.literal(UNIQUE_ORPHAN_DELETION_CONFIRMATION)),
    cutoff: v.number(),
  },
  handler: async (
    ctx,
    { reviewedFiles, reviewedUniqueFiles = [], confirmUniqueOrphanDeletion, cutoff },
  ): Promise<{ deleted: number }> => {
    const totalReviewedFiles = reviewedFiles.length + reviewedUniqueFiles.length;
    if (totalReviewedFiles === 0 || totalReviewedFiles > MAX_REVIEWED_FILES) {
      throw new Error('Storage deletion requires a bounded reviewed file set');
    }
    checkSelection(reviewedFiles, reviewedUniqueFiles, confirmUniqueOrphanDeletion);

    // Same transaction as the delete: the last check that every target is still the reviewed blob.
    for (const reviewedFile of reviewedFiles) {
      const file = await ctx.db.system.get(reviewedFile.storageId);
      if (!file || file._creationTime > cutoff) {
        throw new Error('Reviewed storage file is missing or no longer old enough');
      }
      if (file.size !== reviewedFile.size || file.sha256 !== reviewedFile.sha256) {
        throw new Error('Reviewed storage file metadata changed before deletion');
      }

      const retainedFile = await ctx.db.system.get(reviewedFile.retainedStorageId);
      if (!retainedFile) throw new Error('Retained storage duplicate is missing');
      if (retainedFile.size !== reviewedFile.size || retainedFile.sha256 !== reviewedFile.sha256) {
        throw new Error('Retained storage duplicate metadata changed before deletion');
      }
    }

    for (const reviewedFile of reviewedUniqueFiles) {
      const file = await ctx.db.system.get(reviewedFile.storageId);
      if (!file || file._creationTime > cutoff) {
        throw new Error('Reviewed unique storage file is missing or no longer old enough');
      }
      if (file.size !== reviewedFile.size || file.sha256 !== reviewedFile.sha256) {
        throw new Error('Reviewed unique storage file metadata changed before deletion');
      }
    }

    for (const reviewedFile of [...reviewedFiles, ...reviewedUniqueFiles]) {
      await ctx.storage.delete(reviewedFile.storageId);
    }
    return { deleted: totalReviewedFiles };
  },
});

async function collectReferenceSnapshot(ctx: ActionCtx): Promise<ReferenceSnapshot> {
  const usedFileIds = new Set<string>();
  const referencedBySource = emptySourceRecord(() => new Set<string>());
  const referencePagesBySource = emptySourceRecord(() => 0);
  const referenceRowsBySource = emptySourceRecord(() => 0);

  // Tables are paged concurrently: the snapshot is the union of their pages, so
  // the order does not matter, and the action's 10-minute budget is spent on
  // the largest table instead of the sum of all of them.
  await Promise.all(
    STORAGE_TABLES.map(async (source) => {
      let cursor: string | undefined;
      for (;;) {
        const page = await ctx.runQuery(internal.cleanup.collectStorageReferencesPage, {
          source,
          cursor,
        });
        referencePagesBySource[source]++;
        referenceRowsBySource[source] += page.scannedRows;
        for (const storageId of page.storageIds) {
          const id = storageId.toString();
          usedFileIds.add(id);
          referencedBySource[source].add(id);
        }
        if (page.isDone) break;
        cursor = page.continueCursor;
      }
    }),
  );

  return {
    usedFileIds,
    referencedBySource,
    referencePagesBySource,
    referenceRowsBySource,
  };
}

async function collectStorageSnapshot(
  ctx: ActionCtx,
  usedFileIds: Set<string>,
  cutoff: number,
): Promise<StorageSnapshot> {
  const existingFileIds = new Set<string>();
  const filesById = new Map<string, StorageFileSnapshot>();
  const candidateFiles: StorageFileSnapshot[] = [];
  let scannedFiles = 0;
  let cursor: string | undefined;

  for (;;) {
    const page = await ctx.runQuery(internal.cleanup.collectStorageFilesPage, { cursor });
    for (const file of page.files) {
      scannedFiles++;
      const id = file.storageId.toString();
      existingFileIds.add(id);
      filesById.set(id, file);
      if (!usedFileIds.has(id) && file.creationTime <= cutoff) {
        candidateFiles.push(file);
      }
    }
    if (page.isDone) break;
    cursor = page.continueCursor;
  }

  return { scannedFiles, existingFileIds, filesById, candidateFiles };
}

/**
 * The shape of a deletion selection, checked by the action before any read
 * and again by the deleting mutation: unique orphans need the literal
 * confirmation, no blob is selected twice and every retained copy is a
 * different, unselected blob.
 */
function checkSelection(
  reviewedFiles: ReviewedStorageFile[],
  uniqueFiles: ReviewedUniqueStorageFile[],
  confirmUniqueOrphanDeletion: typeof UNIQUE_ORPHAN_DELETION_CONFIRMATION | undefined,
): void {
  if (uniqueFiles.length > 0 && confirmUniqueOrphanDeletion !== UNIQUE_ORPHAN_DELETION_CONFIRMATION) {
    throw new Error('Unique orphan deletion requires explicit confirmation');
  }
  if (uniqueFiles.length === 0 && confirmUniqueOrphanDeletion !== undefined) {
    throw new Error('Unique orphan confirmation requires reviewedUniqueFiles');
  }
  const storageIds = new Set<string>();
  for (const [index, reviewedFile] of [...reviewedFiles, ...uniqueFiles].entries()) {
    const id = reviewedFile.storageId.toString();
    if (storageIds.has(id)) {
      throw new Error(
        index < reviewedFiles.length
          ? 'reviewedFiles contains duplicate storage IDs'
          : 'Reviewed storage selections contain duplicate storage IDs',
      );
    }
    storageIds.add(id);
    if (!Number.isSafeInteger(reviewedFile.size) || reviewedFile.size < 0 || reviewedFile.sha256.length === 0) {
      throw new Error(
        `${index < reviewedFiles.length ? 'reviewedFiles' : 'reviewedUniqueFiles'} contains invalid storage metadata`,
      );
    }
  }
  for (const reviewedFile of reviewedFiles) {
    if (
      reviewedFile.storageId === reviewedFile.retainedStorageId ||
      storageIds.has(reviewedFile.retainedStorageId.toString())
    ) {
      throw new Error('reviewedFiles must retain a different, unselected duplicate');
    }
  }
}

function validateReviewedFileRequest(
  reviewedFiles: ReviewedStorageFile[] | undefined,
  reviewedUniqueFiles: ReviewedUniqueStorageFile[] | undefined,
  confirmUniqueOrphanDeletion: typeof UNIQUE_ORPHAN_DELETION_CONFIRMATION | undefined,
  dryRun: boolean,
): void {
  if (!reviewedFiles && !reviewedUniqueFiles) {
    if (confirmUniqueOrphanDeletion !== undefined) {
      throw new Error('Unique orphan confirmation requires reviewedUniqueFiles');
    }
    if (!dryRun) {
      throw new Error('Destructive storage cleanup requires reviewedFiles');
    }
    return;
  }
  if (reviewedFiles && (reviewedFiles.length === 0 || reviewedFiles.length > MAX_REVIEWED_FILES)) {
    throw new Error('reviewedFiles must contain between 1 and 50 files');
  }
  if (reviewedUniqueFiles && (reviewedUniqueFiles.length === 0 || reviewedUniqueFiles.length > MAX_REVIEWED_FILES)) {
    throw new Error('reviewedUniqueFiles must contain between 1 and 50 files');
  }
  if ((reviewedFiles?.length ?? 0) + (reviewedUniqueFiles?.length ?? 0) > MAX_REVIEWED_FILES) {
    throw new Error('Reviewed storage file set cannot exceed 50 files');
  }
  checkSelection(reviewedFiles ?? [], reviewedUniqueFiles ?? [], confirmUniqueOrphanDeletion);
}

function validateCandidateManifestRequest(
  candidateManifestLimit: number | undefined,
  dryRun: boolean,
  reviewedFiles: ReviewedStorageFile[] | undefined,
  reviewedUniqueFiles: ReviewedUniqueStorageFile[] | undefined,
  confirmUniqueOrphanDeletion: typeof UNIQUE_ORPHAN_DELETION_CONFIRMATION | undefined,
): void {
  if (candidateManifestLimit === undefined) return;
  if (
    !Number.isSafeInteger(candidateManifestLimit) ||
    candidateManifestLimit < 1 ||
    candidateManifestLimit > MAX_CANDIDATE_MANIFEST_FILES
  ) {
    throw new Error('candidateManifestLimit must be an integer between 1 and 50');
  }
  if (!dryRun) {
    throw new Error('Candidate manifest mode is read-only');
  }
  if (reviewedFiles !== undefined || reviewedUniqueFiles !== undefined || confirmUniqueOrphanDeletion !== undefined) {
    throw new Error('Candidate manifest mode cannot include deletion selections');
  }
}

/**
 * Re-check one reviewed blob against a reference and storage snapshot: still
 * present, unreferenced, old enough and byte-identical to the review. A
 * duplicate-backed file (`retainedStorageId`) needs that exact copy to be
 * present and referenced; a unique one must have no exact copy at all.
 */
function checkReviewed<F extends ReviewedUniqueStorageFile & { retainedStorageId?: Id<'_storage'> }>(
  reviewedFile: F,
  references: ReferenceSnapshot,
  storage: StorageSnapshot,
): F {
  const retained = reviewedFile.retainedStorageId;
  const label = retained ? 'Reviewed storage file' : 'Reviewed unique storage file';
  const id = reviewedFile.storageId.toString();
  const file = storage.filesById.get(id);
  if (!file) throw new Error(`${label} is missing`);
  if (references.usedFileIds.has(id)) throw new Error(`${label} is now referenced`);
  if (!storage.candidateFiles.some((candidate) => candidate.storageId === file.storageId)) {
    throw new Error(`${label} is not old enough for deletion`);
  }
  if (file.size !== reviewedFile.size || file.sha256 !== reviewedFile.sha256) {
    throw new Error(`${label} metadata does not match the current file`);
  }
  const reviewed = { storageId: file.storageId, size: file.size, sha256: file.sha256 };

  if (!retained) {
    const hasExactDuplicate = [...storage.filesById.values()].some(
      (other) => other.storageId !== file.storageId && other.size === file.size && other.sha256 === file.sha256,
    );
    if (hasExactDuplicate) throw new Error(`${label} has an exact duplicate`);
    return reviewed as F;
  }
  const retainedFile = storage.filesById.get(retained.toString());
  if (!retainedFile) throw new Error('Retained storage duplicate is missing');
  if (!references.usedFileIds.has(retained.toString())) {
    throw new Error('Retained storage duplicate is no longer referenced');
  }
  if (retainedFile.size !== reviewedFile.size || retainedFile.sha256 !== reviewedFile.sha256) {
    throw new Error('Retained storage duplicate is not an exact match');
  }
  return { ...reviewed, retainedStorageId: retainedFile.storageId } as F;
}

function checkAllReviewed<F extends ReviewedUniqueStorageFile & { retainedStorageId?: Id<'_storage'> }>(
  references: ReferenceSnapshot,
  storage: StorageSnapshot,
  files: F[],
): F[] {
  return files.map((file) => checkReviewed(file, references, storage));
}

function buildAuditResult(
  dryRun: boolean,
  references: ReferenceSnapshot,
  storage: StorageSnapshot,
  deletedFiles: number,
  reviewedCandidateFiles: number,
  candidateManifestLimit?: number,
): CleanupAuditResult {
  const missingReferencesBySource = Object.fromEntries(
    STORAGE_TABLES.map((source) => [
      source,
      [...references.referencedBySource[source]].filter((id) => !storage.existingFileIds.has(id)).length,
    ]),
  ) as Record<StorageTable, number>;
  const missingReferencedFiles = [...references.usedFileIds].filter((id) => !storage.existingFileIds.has(id)).length;

  const candidateManifest =
    candidateManifestLimit === undefined
      ? undefined
      : [...storage.candidateFiles]
          .sort(
            (left, right) =>
              left.creationTime - right.creationTime ||
              left.storageId.toString().localeCompare(right.storageId.toString()),
          )
          .slice(0, candidateManifestLimit);

  return {
    dryRun,
    scannedFiles: storage.scannedFiles,
    referencedFiles: references.usedFileIds.size,
    missingReferencedFiles,
    missingReferencesBySource,
    candidateFiles: storage.candidateFiles.length,
    reviewedCandidateFiles,
    unreviewedCandidateFiles: storage.candidateFiles.length - reviewedCandidateFiles,
    deletedFiles,
    referencePagesBySource: references.referencePagesBySource,
    referenceRowsBySource: references.referenceRowsBySource,
    ...(candidateManifest && {
      candidateManifest,
      candidateManifestTruncated: storage.candidateFiles.length > candidateManifest.length,
    }),
  };
}

/**
 * Audit orphaned files without reading the whole database in one transaction.
 *
 * The action orchestrates bounded queries, so production-sized aiJobs payloads
 * cannot exceed Convex's per-function read limit. Destructive execution takes
 * a second full reference/storage snapshot and aborts if references changed or
 * any referenced blob is missing. Duplicate-backed writes require an exact
 * referenced copy to retain. Unique-orphan writes require a separate exact
 * metadata list plus a literal confirmation, and fail if any exact copy exists.
 * The final mutation validates the whole set before deleting any file.
 */
export const cleanupOrphanedFiles = internalAction({
  args: {
    dryRun: v.optional(v.boolean()),
    reviewedFiles: v.optional(v.array(reviewedStorageFileValidator)),
    reviewedUniqueFiles: v.optional(v.array(reviewedUniqueStorageFileValidator)),
    confirmUniqueOrphanDeletion: v.optional(v.literal(UNIQUE_ORPHAN_DELETION_CONFIRMATION)),
    candidateManifestLimit: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { dryRun = true, reviewedFiles, reviewedUniqueFiles, confirmUniqueOrphanDeletion, candidateManifestLimit },
  ): Promise<CleanupAuditResult> => {
    validateCandidateManifestRequest(
      candidateManifestLimit,
      dryRun,
      reviewedFiles,
      reviewedUniqueFiles,
      confirmUniqueOrphanDeletion,
    );
    validateReviewedFileRequest(reviewedFiles, reviewedUniqueFiles, confirmUniqueOrphanDeletion, dryRun);

    const cutoff = Date.now() - MIN_ORPHAN_AGE_MS;
    const firstReferences = await collectReferenceSnapshot(ctx);
    const firstStorage = await collectStorageSnapshot(ctx, firstReferences.usedFileIds, cutoff);
    const firstReviewedFiles = reviewedFiles ? checkAllReviewed(firstReferences, firstStorage, reviewedFiles) : [];
    const firstReviewedUniqueFiles = reviewedUniqueFiles
      ? checkAllReviewed(firstReferences, firstStorage, reviewedUniqueFiles)
      : [];
    const firstReviewedCount = firstReviewedFiles.length + firstReviewedUniqueFiles.length;
    const firstResult = buildAuditResult(
      true,
      firstReferences,
      firstStorage,
      0,
      firstReviewedCount,
      candidateManifestLimit,
    );

    if (dryRun) return firstResult;
    if (firstResult.missingReferencedFiles > 0) {
      throw new Error('Refusing storage deletion while referenced files are missing');
    }

    // A second complete snapshot narrows the non-transactional action race. If
    // any reference changed during the audit, fail closed and require a retry.
    const confirmedReferences = await collectReferenceSnapshot(ctx);
    if (!sameStringSet(firstReferences.usedFileIds, confirmedReferences.usedFileIds)) {
      throw new Error('Storage references changed during cleanup; retry from dry-run');
    }
    const confirmedStorage = await collectStorageSnapshot(ctx, confirmedReferences.usedFileIds, cutoff);
    const confirmedReviewedFiles = checkAllReviewed(confirmedReferences, confirmedStorage, firstReviewedFiles);
    const confirmedReviewedUniqueFiles = checkAllReviewed(
      confirmedReferences,
      confirmedStorage,
      firstReviewedUniqueFiles,
    );
    const confirmedReviewedCount = confirmedReviewedFiles.length + confirmedReviewedUniqueFiles.length;
    const confirmedResult = buildAuditResult(false, confirmedReferences, confirmedStorage, 0, confirmedReviewedCount);
    if (confirmedResult.missingReferencedFiles > 0) {
      throw new Error('Refusing storage deletion while referenced files are missing');
    }

    const result: { deleted: number } = await ctx.runMutation(internal.cleanup.deleteStorageCandidates, {
      reviewedFiles: confirmedReviewedFiles,
      reviewedUniqueFiles: confirmedReviewedUniqueFiles,
      confirmUniqueOrphanDeletion,
      cutoff,
    });

    return buildAuditResult(false, confirmedReferences, confirmedStorage, result.deleted, confirmedReviewedCount);
  },
});

/** Per-run deletion cap of `purgeUnreferencedUploads`; the next daily run takes the rest. */
const MAX_UPLOAD_PURGE_FILES = 500;
const UPLOAD_PURGE_BATCH_SIZE = 50;

/**
 * `settings` key that turns on the automatic deletion of unreferenced non-audio
 * uploads (lib/settingsRegistry.ts). Off until an operator has reviewed the
 * dry-run on dev and prod: the daily run
 * only reports those files.
 */
export const OTHER_UPLOAD_PURGE_SETTING = 'cleanup.purgeUnreferencedUploads' satisfies SettingKey;

function otherUploadPurgeEnabled(ctx: QueryCtx | MutationCtx): Promise<boolean> {
  return readSetting(ctx, OTHER_UPLOAD_PURGE_SETTING);
}

export const isOtherUploadPurgeEnabled = internalQuery({
  args: {},
  handler: (ctx): Promise<boolean> => otherUploadPurgeEnabled(ctx),
});

/**
 * Latest creation time an unreferenced blob may have to be purged. Recorded
 * answers go after the audio retention window (1 h); any other
 * upload (CV files, page images, screenshots, avatars) after
 * `MIN_ORPHAN_AGE_MS`, far past the 30 min claim window of
 * `requireFreshUpload`, so a blob that old can no longer be attached.
 */
function uploadPurgeCutoff(contentType: string | undefined, now: number): number {
  return isAudioAnswerType(contentType) ? now - RECORDED_AUDIO_RETENTION_MS : now - MIN_ORPHAN_AGE_MS;
}

/**
 * Delete one batch of unreferenced uploads. Every target is re-checked in the
 * transaction that deletes it: still present, still old enough for its type,
 * a non-audio file only while the setting is on, and not claimed
 * (`audioOwners`) or published (`resourceFiles`) since the audit snapshot.
 * Those two are the references with an index; the rest are covered by the
 * action's second snapshot and cannot newly point at a blob this old
 * (`requireFreshUpload` / the reserve refuse uploads past 30 min).
 */
export const deleteUnreferencedUploads = internalMutation({
  args: { storageIds: v.array(v.id('_storage')), now: v.number() },
  handler: async (ctx, { storageIds, now }): Promise<{ deleted: number }> => {
    if (storageIds.length > UPLOAD_PURGE_BATCH_SIZE) throw new Error('Upload purge batch is too large');
    const othersEnabled = await otherUploadPurgeEnabled(ctx);
    let deleted = 0;
    for (const storageId of storageIds) {
      const file = await ctx.db.system.get(storageId);
      if (!file || file._creationTime > uploadPurgeCutoff(file.contentType, now)) continue;
      if (!othersEnabled && !isAudioAnswerType(file.contentType)) continue;
      if (await isResourceFile(ctx, storageId)) continue;
      const claim = await ctx.db
        .query('audioOwners')
        .withIndex('by_storage', (q) => q.eq('storageId', storageId))
        .first();
      if (claim) continue;
      await ctx.storage.delete(storageId);
      deleted++;
    }
    return { deleted };
  },
});

const MAX_OTHER_UPLOAD_MANIFEST = 50;

interface OtherUploadReport {
  /** Whether the setting allowed deleting them on this run. */
  enabled: boolean;
  candidateFiles: number;
  deletedFiles: number;
  /** Why deletion was refused although enabled (the cleanupOrphanedFiles safeguards). */
  blockedReason?: 'missing_referenced_files' | 'references_changed';
  /** Oldest candidates, metadata only, for the review before enabling. */
  manifest: Array<{ storageId: Id<'_storage'>; creationTime: number; size: number; contentType?: string }>;
}

interface UploadPurgeResult {
  dryRun: boolean;
  scannedFiles: number;
  /** Recorded answers (audio): always purged by the daily run. */
  candidateFiles: number;
  deletedFiles: number;
  otherUploads: OtherUploadReport;
}

/**
 * Delete uploads that no table references.
 * A refused transcription reserve rolls back its `audioOwners` claim, a user
 * can leave before transcribing or before a CV is attached, and an upload URL
 * can be used without ever attaching the blob, so those blobs have no row for
 * `audioOwnership.purgeStaleAudio` or the retention sweep to find.
 *
 * A blob is a candidate only when absent from every storage reference in the
 * schema (`STORAGE_TABLES`, two full snapshots) and older than
 * `uploadPurgeCutoff` for its type. Recorded answers are deleted on every
 * `dryRun: false` run. Other uploads are only reported (count plus a bounded
 * manifest) until `OTHER_UPLOAD_PURGE_SETTING` is `true`, and even then are
 * kept when any referenced file is missing or the references changed between
 * the snapshots, the same stops `cleanupOrphanedFiles` applies. Daily cron with
 * `dryRun: false`; manual runs default to a dry run.
 */
export const purgeUnreferencedUploads = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun = true }): Promise<UploadPurgeResult> => {
    const now = Date.now();
    const enabled: boolean = await ctx.runQuery(internal.cleanup.isOtherUploadPurgeEnabled, {});
    const references = await collectReferenceSnapshot(ctx);
    // The audio cutoff is the latest of the two; the per-type filter narrows it.
    const storage = await collectStorageSnapshot(ctx, references.usedFileIds, now - RECORDED_AUDIO_RETENTION_MS);
    const candidates = storage.candidateFiles.filter(
      (file) => file.creationTime <= uploadPurgeCutoff(file.contentType, now),
    );
    const audio = candidates.filter((file) => isAudioAnswerType(file.contentType));
    const others = candidates.filter((file) => !isAudioAnswerType(file.contentType));
    const otherUploads: OtherUploadReport = {
      enabled,
      candidateFiles: others.length,
      deletedFiles: 0,
      manifest: [...others]
        .sort((left, right) => left.creationTime - right.creationTime)
        .slice(0, MAX_OTHER_UPLOAD_MANIFEST)
        .map(({ storageId, creationTime, size, contentType }) => ({ storageId, creationTime, size, contentType })),
    };
    const result: UploadPurgeResult = {
      dryRun,
      scannedFiles: storage.scannedFiles,
      candidateFiles: audio.length,
      deletedFiles: 0,
      otherUploads,
    };
    if (others.length > 0 && !enabled) {
      console.log(`[cleanup] ${others.length} unreferenced non-audio upload(s) kept: deletion is not enabled`);
    }
    if (dryRun) return result;

    // A reference written while the first snapshot ran keeps its blob.
    const confirmed = await collectReferenceSnapshot(ctx);
    const keep = (file: StorageFileSnapshot) => !confirmed.usedFileIds.has(file.storageId.toString());
    const audioTargets = audio.filter(keep).slice(0, MAX_UPLOAD_PURGE_FILES);
    let otherTargets: StorageFileSnapshot[] = [];
    if (enabled && others.length > 0) {
      const missingReferencedFiles = [...confirmed.usedFileIds].some((id) => !storage.existingFileIds.has(id));
      if (missingReferencedFiles) otherUploads.blockedReason = 'missing_referenced_files';
      else if (!sameStringSet(references.usedFileIds, confirmed.usedFileIds)) {
        otherUploads.blockedReason = 'references_changed';
      } else otherTargets = others.filter(keep).slice(0, MAX_UPLOAD_PURGE_FILES - audioTargets.length);
      if (otherUploads.blockedReason) {
        console.error(`[cleanup] non-audio upload purge refused: ${otherUploads.blockedReason}`);
      }
    }

    const deleteInBatches = async (files: StorageFileSnapshot[]): Promise<number> => {
      let deleted = 0;
      for (let i = 0; i < files.length; i += UPLOAD_PURGE_BATCH_SIZE) {
        const batch = files.slice(i, i + UPLOAD_PURGE_BATCH_SIZE).map((file) => file.storageId);
        const outcome: { deleted: number } = await ctx.runMutation(internal.cleanup.deleteUnreferencedUploads, {
          storageIds: batch,
          now,
        });
        deleted += outcome.deleted;
      }
      return deleted;
    };
    result.deletedFiles = await deleteInBatches(audioTargets);
    otherUploads.deletedFiles = await deleteInBatches(otherTargets);
    return result;
  },
});
