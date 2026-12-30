'use node';

import { action } from './_generated/server';
import { internal } from './_generated/api';
import { transcribeAudioBlob } from './lib/whisper';
import { computeWER } from '../src/lib/ai/utils/wer';

/**
 * Offline ASR eval harness (#3): re-transcribe every fixed sample with hosted
 * Whisper, compute WER against its ground-truth transcript, and persist the
 * result. Reproducible quality measure over a labeled dataset, surfaced in the
 * admin ASR Quality dashboard alongside live operational metrics.
 *
 * Admin-gated. Runs in the Node runtime (OpenAI Whisper fetch + multipart).
 */
// eslint-disable-next-line @convex-dev/require-access-control -- admin check runs in internal asrEvalQueries.assertAdminAndListSamples
export const runAsrEval = action({
  args: {},
  handler: async (
    ctx,
  ): Promise<{
    evaluated: number;
    failed: number;
    meanWer: number | null;
    meanLatencyMs: number | null;
  }> => {
    // Admin gate + sample fetch in a single DB-context call (actions have no ctx.db).
    const samples = await ctx.runQuery(internal.asrEvalQueries.assertAdminAndListSamples, {});

    type Sample = (typeof samples)[number];
    const evaluateSample = async (sample: Sample): Promise<{ wer: number; latencyMs: number } | null> => {
      try {
        const url = await ctx.storage.getUrl(sample.audioStorageId);
        if (!url) throw new Error('Audio not found in storage');
        const audioRes = await fetch(url);
        if (!audioRes.ok) throw new Error(`Failed to read audio: ${audioRes.status}`);
        const audioBlob = await audioRes.blob();

        const { transcript, latencyMs } = await transcribeAudioBlob(audioBlob, sample.locale);
        const { wer } = computeWER(sample.groundTruthTranscript, transcript);

        await ctx.runMutation(internal.asrEvalQueries.recordResult, {
          id: sample._id,
          wer,
          hypothesis: transcript,
          latencyMs,
        });
        return { wer, latencyMs };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await ctx.runMutation(internal.asrEvalQueries.recordError, { id: sample._id, error: message });
        return null;
      }
    };

    // Run samples in bounded-concurrency batches: parallel within a batch (the
    // transcription calls are independent) while capping in-flight requests to
    // stay under the OpenAI rate limit.
    const BATCH_SIZE = 5;
    const wers: number[] = [];
    const latencies: number[] = [];
    let failed = 0;

    for (let i = 0; i < samples.length; i += BATCH_SIZE) {
      const batch = samples.slice(i, i + BATCH_SIZE);
      const outcomes = await Promise.all(batch.map(evaluateSample));
      for (const outcome of outcomes) {
        if (outcome) {
          wers.push(outcome.wer);
          latencies.push(outcome.latencyMs);
        } else {
          failed++;
        }
      }
    }

    const mean = (xs: number[]): number | null =>
      xs.length === 0 ? null : Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000;

    return {
      evaluated: wers.length,
      failed,
      meanWer: mean(wers),
      meanLatencyMs:
        latencies.length === 0 ? null : Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
    };
  },
});
