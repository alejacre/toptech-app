import { ConvexError } from 'convex/values';
import type { MutationCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { AUDIO_ANSWER_RULE, checkUploadMetadata, isResourceFile, RECORDED_AUDIO_RETENTION_MS } from './uploadGuards';
import { adjustUserWindow, consumeUserWindow } from './userWindowCounter';
import { isAccountBlocked, loadUserLimits } from './aiAdmission';
import {
  AUDIO_UPLOAD_URLS_PER_DAY,
  TRANSCRIPTION_CALLS_PER_MINUTE,
  TRANSCRIPTION_DAILY_CALLS,
  TRANSCRIPTION_DAILY_SECONDS,
  TRANSCRIPTION_MAX_BYTES_PER_SECOND,
  TRANSCRIPTION_MAX_SECONDS,
} from './transcriptionLimits';

/**
 * A recorded onboarding answer, from upload to deletion. The browser uploads the blob through an upload URL (`issueUploadUrl`),
 * the Whisper action (`transcription.transcribeAudio`, a Node action without
 * ctx.db) reserves the call (`reserveTranscription`), and settles it once
 * Whisper answers (`settleTranscription`): on success the audio is deleted at
 * once and only the transcript is kept. Blobs a failed call left behind are
 * purged later (`purgeStaleAudioPage`).
 *
 * Ownership is "first transcriber owns": the first reservation for a blob
 * claims it for the caller (`audioOwners`); later ones succeed only for that
 * owner. A user is always the first to transcribe their own fresh upload, so
 * the legitimate flow passes while another user's storageId is refused.
 */

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const ENDPOINT_UPLOAD = 'upload:audioAnswer';
const ENDPOINT_BURST = 'whisper:burst';
const ENDPOINT_CALLS = 'whisper:calls';
const ENDPOINT_SECONDS = 'whisper:seconds';

type TranscriptionRefusal =
  | 'blocked'
  | 'invalid_audio'
  | 'not_owner'
  | 'already_transcribed'
  | 'too_long'
  | 'rate_limited'
  | 'daily_calls'
  | 'daily_minutes';

function refuse(reason: TranscriptionRefusal): never {
  // Throwing (not returning) rolls back every write of the transaction, so a
  // refused request never leaves a claim or a partly-incremented window behind.
  throw new ConvexError({ code: 'TRANSCRIPTION_REFUSED', reason });
}

/** A signed upload URL for one recorded answer, capped per user per day so it cannot be farmed for storage. */
export async function issueUploadUrl(ctx: MutationCtx, userId: Id<'users'>): Promise<string> {
  const allowed = await consumeUserWindow(ctx, {
    key: userId.toString(),
    endpoint: ENDPOINT_UPLOAD,
    amount: 1,
    limit: AUDIO_UPLOAD_URLS_PER_DAY,
    windowMs: DAY_MS,
  });
  if (!allowed) throw new ConvexError('Upload limit reached');
  return await ctx.storage.generateUploadUrl();
}

/** The caller's claim on the blob (made now when it has none), or null when another user owns it or it is gone. */
async function claimAudio(
  ctx: MutationCtx,
  storageId: Id<'_storage'>,
  userId: Id<'users'>,
): Promise<Doc<'audioOwners'> | null> {
  // A blob that no longer exists gets no claim, which could never authorize a read.
  if (!(await ctx.storage.getUrl(storageId))) return null;
  const existing = await ctx.db
    .query('audioOwners')
    .withIndex('by_storage', (q) => q.eq('storageId', storageId))
    .first();
  if (existing) return existing.userId === userId ? existing : null;
  const id = await ctx.db.insert('audioOwners', { storageId, userId, createdAt: Date.now() });
  return await ctx.db.get(id);
}

/**
 * Every check runs here, in one transaction, before the action fetches the
 * audio or pays OpenAI: blocked accounts are refused; the blob must be a
 * fresh audio upload within size limits, owned by the caller, and never
 * transcribed, so one upload cannot be paid for twice; the declared length
 * must be at most `TRANSCRIPTION_MAX_SECONDS` and consistent with the blob
 * size; per-user burst, daily call and daily audio-second windows apply. The
 * seconds window holds the declared length until the call settles.
 */
export async function reserveTranscription(
  ctx: MutationCtx,
  { userId, storageId, declaredSeconds }: { userId: Id<'users'>; storageId: Id<'_storage'>; declaredSeconds: number },
): Promise<{ reservedSeconds: number }> {
  if (isAccountBlocked(await loadUserLimits(ctx.db, userId))) refuse('blocked');

  if (!Number.isFinite(declaredSeconds) || declaredSeconds > TRANSCRIPTION_MAX_SECONDS) refuse('too_long');
  const reservedSeconds = Math.max(1, Math.ceil(declaredSeconds));

  const meta = await ctx.db.system.get(storageId);
  if (!meta || checkUploadMetadata(meta, AUDIO_ANSWER_RULE, Date.now()) !== 'ok') refuse('invalid_audio');
  if (await isResourceFile(ctx, storageId)) refuse('invalid_audio');
  // A blob far bigger than its declared length would be a longer recording.
  if (meta.size > reservedSeconds * TRANSCRIPTION_MAX_BYTES_PER_SECOND + 64 * 1024) refuse('too_long');

  const claim = await claimAudio(ctx, storageId, userId);
  if (!claim) refuse('not_owner');
  if (claim.transcribedAt !== undefined) refuse('already_transcribed');

  const key = userId.toString();
  const windows = [
    { endpoint: ENDPOINT_BURST, amount: 1, limit: TRANSCRIPTION_CALLS_PER_MINUTE, windowMs: MINUTE_MS },
    { endpoint: ENDPOINT_CALLS, amount: 1, limit: TRANSCRIPTION_DAILY_CALLS, windowMs: DAY_MS },
    { endpoint: ENDPOINT_SECONDS, amount: reservedSeconds, limit: TRANSCRIPTION_DAILY_SECONDS, windowMs: DAY_MS },
  ] as const;
  const refusals = ['rate_limited', 'daily_calls', 'daily_minutes'] as const;
  for (const [index, window] of windows.entries()) {
    if (!(await consumeUserWindow(ctx, { key, ...window }))) refuse(refusals[index]);
  }

  await ctx.db.patch(claim._id, { transcribedAt: Date.now() });
  return { reservedSeconds };
}

/** Delete a recorded answer and every ownership claim on it. The audio is never played back. */
async function deleteRecordedAudio(ctx: MutationCtx, storageId: Id<'_storage'>): Promise<void> {
  // A blob has one claim; a legacy duplicate is removed with it.
  // eslint-disable-next-line @convex-dev/no-collect-in-query
  const claims = await ctx.db
    .query('audioOwners')
    .withIndex('by_storage', (q) => q.eq('storageId', storageId))
    .collect();
  for (const claim of claims) await ctx.db.delete(claim._id);
  if (await ctx.db.system.get(storageId)) await ctx.storage.delete(storageId);
}

/**
 * Settle one reservation after the Whisper call. On success the seconds window
 * is corrected to the duration Whisper reported (which may exceed the declared
 * length; the excess still counts), and the audio and its claim are deleted.
 * On failure the declared seconds are returned and the blob may be retried;
 * the call itself stays counted, and the stale-audio purge deletes the blob
 * once it is too old to retry.
 */
export async function settleTranscription(
  ctx: MutationCtx,
  args: {
    userId: Id<'users'>;
    storageId: Id<'_storage'>;
    reservedSeconds: number;
    audioSeconds?: number;
    succeeded: boolean;
  },
): Promise<void> {
  const { userId, storageId, reservedSeconds, audioSeconds } = args;
  const key = userId.toString();
  if (args.succeeded) {
    const actual =
      audioSeconds !== undefined && Number.isFinite(audioSeconds) ? Math.ceil(audioSeconds) : reservedSeconds;
    if (actual !== reservedSeconds) {
      await adjustUserWindow(ctx, { key, endpoint: ENDPOINT_SECONDS, delta: actual - reservedSeconds });
    }
    await deleteRecordedAudio(ctx, storageId);
    return;
  }
  await adjustUserWindow(ctx, { key, endpoint: ENDPOINT_SECONDS, delta: -reservedSeconds });
  const owner = await ctx.db
    .query('audioOwners')
    .withIndex('by_storage', (q) => q.eq('storageId', storageId))
    .first();
  if (owner && owner.userId === userId) await ctx.db.patch(owner._id, { transcribedAt: undefined });
}

const PURGE_PAGE_SIZE = 100;

/**
 * One page of the stale-audio purge: recorded answers that outlived their
 * transcription (left by a failed Whisper call, or stored before audio was
 * deleted on success). Recordings that never got a claim are deleted by
 * `cleanup.purgeUnreferencedUploads`. ASR eval samples are admin datasets, so
 * their blobs are kept (only a stray claim on them is dropped). `dryRun`
 * reports what the page would delete.
 */
export async function purgeStaleAudioPage(
  ctx: MutationCtx,
  { cursor, dryRun }: { cursor: string | null; dryRun: boolean },
): Promise<{ deletedClaims: number; deletedFiles: number; isDone: boolean; continueCursor: string }> {
  const cutoff = Date.now() - RECORDED_AUDIO_RETENTION_MS;
  const page = await ctx.db.query('audioOwners').paginate({ cursor, numItems: PURGE_PAGE_SIZE });
  const stale = page.page.filter((claim) => claim.createdAt < cutoff);
  const evalAudio = new Set<string>();
  if (stale.length > 0) {
    // The admin's ASR eval dataset: a few dozen samples.
    // eslint-disable-next-line @convex-dev/no-collect-in-query
    for (const sample of await ctx.db.query('asrEvalSamples').collect()) evalAudio.add(sample.audioStorageId);
  }

  let deletedFiles = 0;
  for (const claim of stale) {
    const exists = (await ctx.db.system.get(claim.storageId)) !== null;
    const deleteFile = exists && !evalAudio.has(claim.storageId);
    if (deleteFile) deletedFiles += 1;
    if (dryRun) continue;
    await ctx.db.delete(claim._id);
    if (deleteFile) await ctx.storage.delete(claim.storageId);
  }
  return { deletedClaims: stale.length, deletedFiles, isDone: page.isDone, continueCursor: page.continueCursor };
}
