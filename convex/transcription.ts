'use node';

import { action } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import { getAuthUserId } from './auth';
import { transcribeAudioBlob } from './lib/whisper';
import { AUDIO_ANSWER_RULE } from './lib/uploadGuards';

/**
 * Hosted Whisper ASR for recorded onboarding answers, the only flow that still
 * records audio (the voice Mock Interview streams over WebRTC and never calls
 * this).
 *
 * The client records with MediaRecorder, uploads the blob through
 * mockInterviews.generateAudioUploadUrl, then calls this action with the
 * storageId and the recorded length. Public by necessity (it runs in the
 * browser user's session), so it enforces everything itself before paying
 * OpenAI: authentication, a blocked-account check, audio
 * ownership, a fresh audio blob within size limits, one transcription per
 * blob, a 5-minute cap on the declared length checked against the blob size,
 * and per-user burst, daily call and daily audio-minute limits
 * (`transcriptionUsage.reserve`, implemented in `lib/recordedAudio.ts`). The minutes are settled to the duration
 * Whisper reports.
 *
 * If OPENAI_API_KEY is unset, a limit is hit or the API fails, this throws; the
 * client catches and keeps the Web Speech transcript already in state.
 */
export const transcribeAudio = action({
  args: {
    storageId: v.id('_storage'),
    locale: v.string(),
    durationSeconds: v.number(),
  },
  handler: async (
    ctx,
    { storageId, locale, durationSeconds },
  ): Promise<{
    transcript: string;
    segments: Array<{ start: number; end: number; text: string }>;
    latencyMs: number;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');

    const { reservedSeconds } = await ctx.runMutation(internal.transcriptionUsage.reserve, {
      userId,
      storageId,
      declaredSeconds: durationSeconds,
    });

    let result: Awaited<ReturnType<typeof transcribeAudioBlob>>;
    try {
      const url = await ctx.storage.getUrl(storageId);
      if (!url) throw new Error('Audio not found in storage');
      const audioRes = await fetch(url);
      if (!audioRes.ok) throw new Error(`Failed to read audio: ${audioRes.status}`);
      const audioBlob = await audioRes.blob();
      // Storage metadata was checked in `reserve`; re-check the bytes we send.
      if (audioBlob.size > AUDIO_ANSWER_RULE.maxBytes) throw new Error('Audio too large');
      result = await transcribeAudioBlob(audioBlob, locale);
    } catch (err) {
      await ctx.runMutation(internal.transcriptionUsage.settle, {
        userId,
        storageId,
        reservedSeconds,
        succeeded: false,
      });
      throw err;
    }

    await ctx.runMutation(internal.transcriptionUsage.settle, {
      userId,
      storageId,
      reservedSeconds,
      audioSeconds: result.durationSeconds,
      succeeded: true,
    });
    return { transcript: result.transcript, segments: result.segments, latencyMs: result.latencyMs };
  },
});
