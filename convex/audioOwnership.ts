import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import { purgeStaleAudioPage } from './lib/recordedAudio';

/**
 * Delete recorded answers that outlived their transcription.
 * Daily cron; chains bounded pages until the table is drained. See
 * `lib/recordedAudio.ts` for what a page deletes and keeps.
 */
export const purgeStaleAudio = internalMutation({
  args: { cursor: v.optional(v.string()), dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { cursor, dryRun = false }) => {
    const page = await purgeStaleAudioPage(ctx, { cursor: cursor ?? null, dryRun });
    if (!dryRun && !page.isDone) {
      await ctx.scheduler.runAfter(0, internal.audioOwnership.purgeStaleAudio, { cursor: page.continueCursor });
    }
    return { dryRun, deletedClaims: page.deletedClaims, deletedFiles: page.deletedFiles, isDone: page.isDone };
  },
});
