import { END_INTERVIEW_TOOL, LAST_QUESTION_CUE_LEAD_SECONDS, type TimeCue } from '@/lib/voice-interview/realtime';
import { isVoiceSessionErrorCode, type VoiceSessionErrorCode } from '@/lib/voice-interview/session-request';
import type { VoiceEndReason, VoiceUsage } from '../../../../convex/lib/voiceInterviewValidators';

/**
 * Pure pieces of the browser side of the Realtime call: time cues, usage
 * accounting and the end-of-interview signal. Kept out of the hook so they
 * can be tested without WebRTC.
 */

export interface ScheduledCue {
  cue: TimeCue;
  atSeconds: number;
}

/** Below this length a "last question" cue would land almost at the start. */
const TWO_MINUTE_CUE_MIN_SECONDS = 150;

export function scheduleTimeCues(plannedSeconds: number): ScheduledCue[] {
  if (!Number.isFinite(plannedSeconds) || plannedSeconds <= 0) return [];
  const cues: ScheduledCue[] = [];
  if (plannedSeconds > TWO_MINUTE_CUE_MIN_SECONDS) {
    cues.push({ cue: 'two_minutes_left', atSeconds: plannedSeconds - LAST_QUESTION_CUE_LEAD_SECONDS });
  }
  cues.push({ cue: 'time_up', atSeconds: plannedSeconds });
  return cues;
}

/** Cues whose time has come and that have not been sent yet, in order. */
export function dueTimeCues(
  schedule: readonly ScheduledCue[],
  elapsedSeconds: number,
  sent: ReadonlySet<TimeCue>,
): TimeCue[] {
  return schedule.filter((item) => elapsedSeconds >= item.atSeconds && !sent.has(item.cue)).map((item) => item.cue);
}

export type RealtimeUsage = VoiceUsage;

export const emptyUsage: RealtimeUsage = {
  inputAudioTokens: 0,
  inputTextTokens: 0,
  cachedTokens: 0,
  outputAudioTokens: 0,
  outputTextTokens: 0,
};

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Adds the usage of one `response.done` event. */
export function addResponseUsage(total: RealtimeUsage, event: Record<string, unknown>): RealtimeUsage {
  const usage = record(record(event.response).usage);
  const input = record(usage.input_token_details);
  const output = record(usage.output_token_details);
  return {
    inputAudioTokens: total.inputAudioTokens + num(input.audio_tokens),
    inputTextTokens: total.inputTextTokens + num(input.text_tokens),
    cachedTokens: total.cachedTokens + num(input.cached_tokens),
    outputAudioTokens: total.outputAudioTokens + num(output.audio_tokens),
    outputTextTokens: total.outputTextTokens + num(output.text_tokens),
  };
}

export function hasUsage(usage: RealtimeUsage): boolean {
  return Object.values(usage).some((value) => value > 0);
}

/**
 * The end_interview call of a `response.done`, if any, and whether that same
 * response spoke (a silent end needs the goodbye asked for explicitly).
 */
export function endOfInterviewRequest(event: Record<string, unknown>): { callId: string; spoke: boolean } | null {
  const output = record(event.response).output;
  if (!Array.isArray(output)) return null;
  const call = output.map(record).find((entry) => entry.type === 'function_call' && entry.name === END_INTERVIEW_TOOL);
  if (!call) return null;
  const spoke = output.map(record).some(
    (entry) =>
      entry.type === 'message' &&
      Array.isArray(entry.content) &&
      entry.content.some((part) => {
        const content = record(part);
        return (
          content.type === 'output_audio' && typeof content.transcript === 'string' && content.transcript.trim() !== ''
        );
      }),
  );
  return { callId: typeof call.call_id === 'string' ? call.call_id : '', spoke };
}

/** The endings the browser can observe; 'stale' and 'replaced' are only ever set by the server. */
export type EndReason = Extract<VoiceEndReason, 'user' | 'interviewer' | 'limit' | 'error'>;

/** Seconds of slack before the reserved time at which a server hang-up counts as the time limit. */
const LIMIT_SLACK_SECONDS = 5;

/** Why the call ended when the server hung up on us while live. */
export function serverHangupReason(elapsedSeconds: number, reservedSeconds: number): EndReason {
  return elapsedSeconds >= reservedSeconds - LIMIT_SLACK_SECONDS ? 'limit' : 'error';
}

/** An interview reached its natural end (not cut short by the user or an error). */
export function isCompletedReason(reason: EndReason): boolean {
  return reason === 'interviewer' || reason === 'limit';
}

/** What the failed-call screen explains: one `call.errors.*` message each. */
export type CallErrorCode =
  'NO_MINUTES' | 'RATE_LIMITED' | 'REALTIME_UNAVAILABLE' | 'UNAUTHORIZED' | 'CONNECTION_FAILED' | 'UNKNOWN';

/** The message for each code the session route answers with. */
const SESSION_ERROR_MESSAGE: Record<VoiceSessionErrorCode, CallErrorCode> = {
  NO_MINUTES: 'NO_MINUTES',
  RATE_LIMITED: 'RATE_LIMITED',
  REALTIME_UNAVAILABLE: 'REALTIME_UNAVAILABLE',
  AI_DISABLED: 'REALTIME_UNAVAILABLE',
  // A blocked account is not a sign-in problem, and has no plan to buy.
  BLOCKED: 'UNKNOWN',
  NOT_FOUND: 'UNKNOWN',
  INVALID_STATE: 'UNKNOWN',
  INVALID_REQUEST: 'UNKNOWN',
  SERVER_ERROR: 'UNKNOWN',
};

/**
 * The message for a failed session request: by its `{ error }` code, and by
 * the status only for answers that carry none of ours (the auth and rate-limit
 * wrappers, a proxy).
 */
export function sessionErrorCode(status: number, body: unknown): CallErrorCode {
  const code = record(body).error;
  if (isVoiceSessionErrorCode(code)) return SESSION_ERROR_MESSAGE[code];
  if (status === 429) return 'RATE_LIMITED';
  if (status === 401 || status === 403) return 'UNAUTHORIZED';
  if (status === 502 || status === 503) return 'REALTIME_UNAVAILABLE';
  return 'UNKNOWN';
}

/** mm:ss for the call clock. */
export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
