import { z } from 'zod';

/**
 * Recorded-answer transcription (hosted Whisper). The onboarding interview
 * still records answers; the voice mock interview streams over WebRTC and is
 * validated by its own route (`/api/mock-interview/voice/*`).
 */
const transcriptSegmentSchema = z.object({
  start: z.number(),
  end: z.number(),
  text: z.string(),
});

/**
 * Validates the response of the `transcribeAudio` Convex action on the client
 * before it is trusted as the primary transcript source.
 */
export const transcriptionResultSchema = z.object({
  transcript: z.string(),
  segments: z.array(transcriptSegmentSchema),
  latencyMs: z.number().nonnegative(),
});

export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;
