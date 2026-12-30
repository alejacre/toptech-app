import type { Doc } from '../_generated/dataModel';

/**
 * The transcript comes from the browser (the audio never reaches our servers),
 * so it is bounded by what the call could have carried: the speakers take
 * turns, and even fast speech stays under 25 characters a second. The seconds
 * are the server-settled ones, so a call ended after a few seconds cannot buy
 * the analysis of a long invented interview.
 */
export const TRANSCRIPT_CHARS_PER_SECOND = 25;

/**
 * Shortest call (server-settled seconds) whose transcript may be analysed. The
 * transcript is captured in the browser, so a near-empty call must not buy a
 * full report of an invented interview.
 */
const VOICE_MIN_ANALYSIS_SECONDS = 30;

/** True when a finished call carries answers worth (and allowed) to analyse. */
export function hasAnalysableAnswers(
  session: Pick<Doc<'voiceInterviewSessions'>, 'status' | 'usedSeconds' | 'transcript'>,
): boolean {
  return (
    session.status === 'ended' &&
    (session.usedSeconds ?? 0) >= VOICE_MIN_ANALYSIS_SECONDS &&
    Boolean(session.transcript?.some((turn) => turn.speaker === 'candidate'))
  );
}
