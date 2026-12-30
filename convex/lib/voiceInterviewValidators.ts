import { v, type Infer } from 'convex/values';

/**
 * The voice mock interview contract: the values a call is made of, the limits
 * the server enforces and the Convex validators built from them. The browser,
 * the Next.js routes and Convex all read these, so a limit or a literal changes
 * in one place.
 */

export const VOICE_INTERVIEW_TYPES = ['behavioral', 'technical', 'mixed'] as const;
export const VOICE_INTERVIEW_LANGUAGES = ['es', 'en', 'fr', 'it'] as const;
export const VOICE_INTERVIEW_LENGTHS = [10, 15, 20] as const;
export const VOICE_SPEAKERS = ['interviewer', 'candidate'] as const;
export const VOICE_END_REASONS = ['user', 'interviewer', 'limit', 'stale', 'replaced', 'error'] as const;
export const VOICE_NEXT_STEP_TOOLS = ['resume', 'coverLetter', 'practice', 'none'] as const;

export type VoiceInterviewType = (typeof VOICE_INTERVIEW_TYPES)[number];
export type VoiceInterviewLanguage = (typeof VOICE_INTERVIEW_LANGUAGES)[number];
export type VoiceInterviewLength = (typeof VOICE_INTERVIEW_LENGTHS)[number];
export type VoiceEndReason = (typeof VOICE_END_REASONS)[number];
export type VoiceNextStepTool = (typeof VOICE_NEXT_STEP_TOOLS)[number];

/** Error codes the voice mutations throw as `ConvexError({ code })`. */
export const VOICE_ERROR_CODES = ['NO_MINUTES', 'RATE_LIMITED', 'NOT_FOUND', 'INVALID_STATE', 'BLOCKED'] as const;
export type VoiceErrorCode = (typeof VOICE_ERROR_CODES)[number];

/** Turns kept of one call's transcript. */
export const VOICE_TRANSCRIPT_MAX_TURNS = 300;
/** Characters kept of one transcript turn (spoken or typed). */
export const VOICE_TURN_MAX_CHARS = 4000;
/** Characters kept of a whole transcript, before the per-second bound of `voiceAnalysis`. */
export const VOICE_TRANSCRIPT_MAX_CHARS = 80_000;
/** Live-coach calls billed per interview call. */
export const VOICE_MAX_COACH_TIPS = 40;
export const VOICE_ROLE_MAX_CHARS = 120;
export const VOICE_COMPANY_NAME_MAX_CHARS = 80;

/** Kept for `src/lib/voice-interview/openai.ts`; defined in the model registry. */

function literals<const T extends readonly (string | number)[]>(values: T) {
  return v.union(...values.map((value) => v.literal(value as T[number])));
}

export const voiceInterviewTypeValidator = literals(VOICE_INTERVIEW_TYPES);
export const voiceInterviewLanguageValidator = literals(VOICE_INTERVIEW_LANGUAGES);
export const voiceInterviewLengthValidator = literals(VOICE_INTERVIEW_LENGTHS);
export const voiceEndReasonValidator = literals(VOICE_END_REASONS);

/** Who spoke one caption turn of a voice interview. */
export const voiceTranscriptTurnValidator = v.object({
  speaker: literals(VOICE_SPEAKERS),
  text: v.string(),
  /** True when the candidate typed the answer instead of speaking it. */
  typed: v.optional(v.boolean()),
});
export type VoiceTranscriptTurn = Infer<typeof voiceTranscriptTurnValidator>;

/** Token usage the browser summed from `response.done` events (cost monitoring only, never billing). */
export const voiceUsageValidator = v.object({
  inputAudioTokens: v.number(),
  inputTextTokens: v.number(),
  cachedTokens: v.number(),
  outputAudioTokens: v.number(),
  outputTextTokens: v.number(),
});
export type VoiceUsage = Infer<typeof voiceUsageValidator>;

/** Whole-interview analysis returned by `submit_voice_interview_analysis`. */
export const voiceInterviewAnalysisOutputValidator = v.object({
  overallScore: v.number(),
  verdict: v.string(),
  questions: v.array(
    v.object({
      question: v.string(),
      score: v.number(),
      summary: v.string(),
      missing: v.array(v.string()),
    }),
  ),
  strengths: v.array(v.string()),
  gaps: v.array(v.object({ point: v.string(), quote: v.string() })),
  weakestAnswer: v.object({
    question: v.string(),
    original: v.string(),
    improved: v.string(),
    why: v.string(),
  }),
  nextSteps: v.array(
    v.object({
      action: v.string(),
      tool: literals(VOICE_NEXT_STEP_TOOLS),
    }),
  ),
  deliveryNotes: v.optional(v.string()),
});
export type VoiceInterviewAnalysis = Infer<typeof voiceInterviewAnalysisOutputValidator>;

/** One live-feedback tip, shown only to the candidate (never to the interviewer). */
export const voiceCoachTipValidator = v.object({
  turnIndex: v.number(),
  question: v.string(),
  text: v.string(),
});
export type VoiceCoachTip = Infer<typeof voiceCoachTipValidator>;

/** Which CV the interviewer read: a Mi CV document, a CV Roast's source text, or none. */
export const voiceCvSourceValidator = v.union(
  v.object({ kind: v.literal('resume'), id: v.id('resumeDocuments') }),
  v.object({ kind: v.literal('roast'), id: v.id('cvRoasts') }),
  v.object({ kind: v.literal('none') }),
);
export type VoiceCvSource = Infer<typeof voiceCvSourceValidator>;
/** The same choice as the browser holds it, with plain string ids. */
export type VoiceCvChoice = { kind: Exclude<VoiceCvSource['kind'], 'none'>; id: string } | { kind: 'none' };

/** Bounded, trimmed transcript: what the server stores and the analysis reads. */
export function normalizeTranscript(
  turns: readonly VoiceTranscriptTurn[],
  maxChars = VOICE_TRANSCRIPT_MAX_CHARS,
): VoiceTranscriptTurn[] {
  const budget = Math.min(VOICE_TRANSCRIPT_MAX_CHARS, Math.max(0, Math.floor(maxChars)));
  const result: VoiceTranscriptTurn[] = [];
  let total = 0;
  for (const turn of turns.slice(0, VOICE_TRANSCRIPT_MAX_TURNS)) {
    const text = turn.text
      .trim()
      .slice(0, Math.min(VOICE_TURN_MAX_CHARS, budget - total))
      .trim();
    if (!text) continue;
    total += text.length;
    result.push({ speaker: turn.speaker, text, ...(turn.typed && { typed: true }) });
    if (total >= budget) break;
  }
  return result;
}
