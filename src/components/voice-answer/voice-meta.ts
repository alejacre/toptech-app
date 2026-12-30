import type { TranscriptSegment } from '@/lib/validations/mock-interview';
import type { FluencyMetrics } from '@/lib/ai/utils/fluency';

/**
 * Metadata produced by the hosted-Whisper voice pipeline (#1) when a voice
 * response is submitted. Threaded from InterviewInput up to the page client,
 * which persists it on the mockInterviews record. Absent for text responses
 * and when ASR degrades to the Web Speech fallback (only `transcriptSource`
 * is set in that case). `fluencyMetrics` (#2) is present only when Whisper
 * returned usable segments.
 */
export interface VoiceMeta {
  transcriptSource: 'whisper' | 'webspeech';
  transcriptSegments?: TranscriptSegment[];
  asrLatencyMs?: number;
  fluencyMetrics?: FluencyMetrics;
}
