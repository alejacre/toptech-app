import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { bareMimeType, CV_FILE_RULE, PROFILE_IMAGE_FILE_RULE, type FileRule } from '../../src/lib/utils/upload-rules';

/**
 * Guards for public functions that take a `v.id('_storage')` argument.
 *
 * Convex storage has no owner field, so "this blob is the caller's own upload"
 * is proven by freshness: an upload URL is issued only to the signed-in caller,
 * the resulting id is returned only to them, and it is accepted only within a
 * short window after the upload. Any id the server has already published or
 * stored (resource files, someone else's profile image, an old CV) is older than
 * the window and is refused, so a caller cannot point their account at it and
 * then make the server read, serve or delete it. Size and content type are
 * checked from the storage metadata the server recorded at upload time, never
 * from the client.
 */

/** How long after an upload the caller may attach the blob to their account. */
export const UPLOAD_CLAIM_WINDOW_MS = 30 * 60 * 1000;

export interface UploadRule {
  maxBytes: number;
  /** Lower-cased MIME type without parameters, e.g. `image/png`. */
  allowsType: (mimeType: string) => boolean;
}

const MB = 1024 * 1024;

function ruleFrom(files: FileRule, extraTypes: string[] = []): UploadRule {
  const types = new Set([...Object.keys(files.mimeTypes), ...extraTypes]);
  return { maxBytes: files.maxBytes, allowsType: (type) => types.has(type) };
}

/** Raster images only (src/lib/utils/upload-rules.ts): SVG can carry script and is never accepted as an avatar. */
export const PROFILE_IMAGE_RULE: UploadRule = ruleFrom(PROFILE_IMAGE_FILE_RULE);

/**
 * The CV Roast uploader's PDF and DOCX (src/lib/utils/upload-rules.ts). Some OSes
 * report no type for .docx; the browser then uploads it as a byte stream.
 */
export const CV_SOURCE_RULE: UploadRule = ruleFrom(CV_FILE_RULE, ['application/octet-stream']);

/**
 * Recorded onboarding answers (MediaRecorder: webm/opus, Safari mp4/aac). Sized
 * for the 5-minute transcription cap at a generous bitrate.
 */
export const AUDIO_ANSWER_RULE: UploadRule = {
  maxBytes: 10 * MB,
  allowsType: (type) => type.startsWith('audio/') || type === 'video/webm' || type === 'video/mp4',
};

/**
 * How long a recorded answer may exist before it is purged. Twice the claim
 * window: past it the blob can no longer be transcribed, only leaked.
 */
export const RECORDED_AUDIO_RETENTION_MS = 2 * UPLOAD_CLAIM_WINDOW_MS;

/** Whether stored metadata says the blob is a recorded answer (see AUDIO_ANSWER_RULE). */
export function isAudioAnswerType(contentType: string | undefined): boolean {
  const type = bareMimeType(contentType);
  return type !== '' && AUDIO_ANSWER_RULE.allowsType(type);
}

export type UploadCheck = 'ok' | 'missing' | 'stale' | 'too_large' | 'bad_type';

/** Pure decision over the stored metadata, separated so it can be unit tested. */
export function checkUploadMetadata(
  meta: { _creationTime: number; size: number; contentType?: string } | null,
  rule: UploadRule,
  now: number,
): UploadCheck {
  if (!meta) return 'missing';
  if (now - meta._creationTime > UPLOAD_CLAIM_WINDOW_MS) return 'stale';
  if (meta.size <= 0 || meta.size > rule.maxBytes) return 'too_large';
  const type = bareMimeType(meta.contentType);
  if (!type || !rule.allowsType(type)) return 'bad_type';
  return 'ok';
}

/** Throw unless `storageId` is a fresh upload that satisfies `rule`. */
export async function requireFreshUpload(
  ctx: MutationCtx | QueryCtx,
  storageId: Id<'_storage'>,
  rule: UploadRule,
): Promise<{ size: number; contentType?: string }> {
  const meta = await ctx.db.system.get(storageId);
  const result = checkUploadMetadata(meta, rule, Date.now());
  if (result !== 'ok' || !meta) {
    throw new ConvexError({ code: 'INVALID_UPLOAD', reason: result });
  }
  if (await isResourceFile(ctx, storageId)) {
    throw new ConvexError({ code: 'INVALID_UPLOAD', reason: 'stale' });
  }
  return { size: meta.size, contentType: meta.contentType };
}

/** Whether a blob backs a public resource; such blobs are never user-owned. */
export async function isResourceFile(ctx: MutationCtx | QueryCtx, storageId: Id<'_storage'>): Promise<boolean> {
  const row = await ctx.db
    .query('resourceFiles')
    .withIndex('by_fileId', (q) => q.eq('fileId', storageId))
    .first();
  return row !== null;
}
