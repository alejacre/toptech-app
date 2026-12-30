import { internalMutation } from './_generated/server';
import { v } from 'convex/values';
import { reserveTranscription, settleTranscription } from './lib/recordedAudio';

/**
 * Quota and ownership for hosted Whisper (`transcription.transcribeAudio`, a
 * Node action without ctx.db). The checks and windows live in
 * `lib/recordedAudio.ts`; they run here, in one transaction, before the
 * action fetches the audio or pays OpenAI.
 */

export const reserve = internalMutation({
  args: {
    userId: v.id('users'),
    storageId: v.id('_storage'),
    declaredSeconds: v.number(),
  },
  handler: (ctx, args): Promise<{ reservedSeconds: number }> => reserveTranscription(ctx, args),
});

/** Settle one reservation after the Whisper call (see `settleTranscription`). */
export const settle = internalMutation({
  args: {
    userId: v.id('users'),
    storageId: v.id('_storage'),
    reservedSeconds: v.number(),
    audioSeconds: v.optional(v.number()),
    succeeded: v.boolean(),
  },
  handler: async (ctx, args) => {
    await settleTranscription(ctx, args);
    return null;
  },
});
