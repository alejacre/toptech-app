/**
 * Realtime session configuration for the voice mock interview. Shared by the
 * production route (`/api/mock-interview/voice/session`), the browser call and
 * the automated evaluation (`scripts/voice-eval`), so what we test is exactly
 * what users get.
 */

import type { VoiceInterviewLanguage, VoiceInterviewType } from '../../../convex/lib/voiceInterviewValidators';
import { PROMPT_LANGUAGE_NAME } from '../utils/locale';

export const REALTIME_MODEL = 'gpt-realtime-2.1';
const REALTIME_VOICE = 'marin';
// gpt-4o-transcribe shuts down on 2027-02-26. gpt-transcribe matched or beat it in
// the voice eval (word error 1.1-4.1% against 2.1-5.7%) at a lower per-minute price.
const REALTIME_TRANSCRIPTION_MODEL = 'gpt-transcribe';

/** Kept for the prompt builders; the contract is `convex/lib/voiceInterviewValidators.ts`. */
export type InterviewLanguage = VoiceInterviewLanguage;
export type InterviewType = VoiceInterviewType;

/** The interviewer calls this after its spoken goodbye; the client then hangs up. */
export const END_INTERVIEW_TOOL = 'end_interview';

export function buildRealtimeSession(
  instructions: string,
  language: InterviewLanguage,
  model: string = REALTIME_MODEL,
): Record<string, unknown> {
  return {
    type: 'realtime',
    model,
    instructions,
    output_modalities: ['audio'],
    // Interview turns are short; low effort keeps the reply latency down.
    reasoning: { effort: 'low' },
    audio: {
      input: {
        transcription: { model: REALTIME_TRANSCRIPTION_MODEL, language },
        // Semantic VAD reads whether the answer sounds finished. 'low' made
        // candidates wait 3.5 s (p50) to 8.7 s (p95) after finishing in the
        // voice eval; 'medium' caps the wait at ~4 s.
        turn_detection: { type: 'semantic_vad', eagerness: 'medium' },
        noise_reduction: { type: 'near_field' },
      },
      output: { voice: REALTIME_VOICE },
    },
    tools: [
      {
        type: 'function',
        name: END_INTERVIEW_TOOL,
        description:
          'Ends the interview call. Call it once, in the same response, right after you have spoken your closing words aloud (thanks, the interview is over, feedback appears on screen). Never call it silently, before the goodbye, or mid-interview.',
        parameters: {
          type: 'object',
          properties: {
            reason: { type: 'string', enum: ['completed', 'candidate_request', 'time_up'] },
          },
          required: ['reason'],
        },
      },
    ],
    tool_choice: 'auto',
  };
}

const OPENING: Record<InterviewLanguage, string> = {
  es: 'Empieza ya la entrevista en español: saluda, preséntate en una frase con tu nombre y tu rol, y pide al candidato que te hable de sí mismo. Después calla y escucha.',
  en: 'Start the interview now in English: greet the candidate, introduce yourself in one sentence with your name and role, and ask them to tell you about themselves. Then stop and listen.',
  fr: "Commence l'entretien maintenant en français : salue le candidat, présente-toi en une phrase avec ton prénom et ton rôle, et demande-lui de se présenter. Ensuite tais-toi et écoute.",
  it: 'Inizia ora il colloquio in italiano: saluta il candidato, presentati in una frase con il tuo nome e il tuo ruolo e chiedigli di parlarti di sé. Poi taci e ascolta.',
};

/**
 * Events the client sends on `session.created` so the interviewer speaks first.
 * The cue goes in as a system item, not as `response.instructions`: those
 * replace the session instructions for that response, so the greeting would
 * be spoken without the interviewer persona.
 */
export function openingEvents(language: InterviewLanguage): Record<string, unknown>[] {
  return [
    {
      type: 'conversation.item.create',
      item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: OPENING[language] }] },
    },
    { type: 'response.create' },
  ];
}

export type TimeCue = 'two_minutes_left' | 'time_up';

const TIME_CUES: Record<TimeCue, string> = {
  two_minutes_left:
    '[Interview clock] About a minute and a half of the planned time remains. Do not close yet. Let the candidate finish; in your next turn ask one last short question (ask it, do not just announce it). Close the interview after they answer it.',
  time_up:
    '[Interview clock] The planned time is over. In your next turn, once the candidate finishes, say your short closing words aloud (thanks, the interview is over, feedback appears on screen) and then call end_interview with reason "time_up". Do not ask another question.',
};

/**
 * A system message the client injects when the clock reaches a milestone. It
 * does not trigger a response by itself, so it never interrupts the candidate.
 */
export function timeCueItem(cue: TimeCue): Record<string, unknown> {
  return {
    type: 'conversation.item.create',
    item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: TIME_CUES[cue] }] },
  };
}

/** Typed answer ("type instead" fallback): a user text item followed by a response request. */
export function typedAnswerEvents(text: string): Record<string, unknown>[] {
  return [
    {
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
    },
    { type: 'response.create' },
  ];
}

/** Seconds before the planned end at which the interviewer hears `two_minutes_left`. */
export const LAST_QUESTION_CUE_LEAD_SECONDS = 90;

/**
 * The interviewer sometimes calls end_interview in a turn with no audio, which
 * would hang up in silence. The client answers the tool call and asks for the
 * spoken goodbye with tools off; it hangs up once that audio has played.
 */
export function goodbyeEvents(callId: string, language: InterviewLanguage): Record<string, unknown>[] {
  return [
    {
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: callId, output: '{"ok":true}' },
    },
    {
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'system',
        content: [
          {
            type: 'input_text',
            text: `You ended the interview without saying goodbye aloud. Say your short closing words now in ${PROMPT_LANGUAGE_NAME[language]}: thank the candidate, say the interview is over and that their feedback will appear on screen in a moment. No evaluation, no question.`,
          },
        ],
      },
    },
    { type: 'response.create', response: { tool_choice: 'none' } },
  ];
}
