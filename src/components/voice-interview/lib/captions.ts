/**
 * Live captions of the voice interview, assembled from Realtime server events.
 *
 * Both speakers stream text: the interviewer through
 * `response.output_audio_transcript.*` and the candidate through
 * `conversation.item.input_audio_transcription.*`. The candidate's
 * transcription can arrive after the interviewer has already started
 * answering, so turns are ordered by the conversation (`previous_item_id` of
 * `conversation.item.created/added`), not by arrival.
 */

import { hasAnalysableAnswers } from '../../../../convex/lib/voiceAnalysis';
import {
  normalizeTranscript,
  VOICE_TRANSCRIPT_MAX_TURNS,
  VOICE_TURN_MAX_CHARS,
  type VoiceTranscriptTurn,
} from '../../../../convex/lib/voiceInterviewValidators';

type Speaker = VoiceTranscriptTurn['speaker'];

export interface CaptionTurn {
  /** Realtime conversation item id. */
  id: string;
  speaker: Speaker;
  text: string;
  /** False while the text is still streaming. */
  final: boolean;
  /** Answer typed with the "type instead" fallback. */
  typed?: boolean;
}

export interface CaptionsState {
  turns: CaptionTurn[];
}

export const initialCaptions: CaptionsState = { turns: [] };

export type TranscriptTurn = VoiceTranscriptTurn;

/** Client-only action: the candidate typed an answer (shown before the server echoes it). */
export interface TypedCaptionAction {
  type: 'local.typed';
  id: string;
  text: string;
}

type ServerEvent = { type?: unknown; [key: string]: unknown };

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function speakerForRole(role: unknown): Speaker | null {
  if (role === 'user') return 'candidate';
  if (role === 'assistant') return 'interviewer';
  return null;
}

function findIndex(turns: CaptionTurn[], id: string): number {
  return turns.findIndex((turn) => turn.id === id);
}

/** Places `turn` right after `previousId` (or at the end when that item is unknown). */
function placeAfter(turns: CaptionTurn[], turn: CaptionTurn, previousId: string | null): CaptionTurn[] {
  const without = turns.filter((existing) => existing.id !== turn.id);
  if (!previousId) return [...without, turn];
  const anchor = findIndex(without, previousId);
  if (anchor === -1) return [...without, turn];
  return [...without.slice(0, anchor + 1), turn, ...without.slice(anchor + 1)];
}

function upsertText(
  state: CaptionsState,
  id: string,
  speaker: Speaker,
  update: (previous: string) => string,
  final: boolean,
): CaptionsState {
  if (!id) return state;
  const index = findIndex(state.turns, id);
  if (index === -1) {
    return { turns: [...state.turns, { id, speaker, text: update(''), final }] };
  }
  const turns = [...state.turns];
  const current = turns[index];
  // A typed answer already shows its final text; the server echo adds nothing.
  if (current.typed) return state;
  turns[index] = { ...current, text: update(current.text), final: final || current.final };
  return { turns };
}

function itemText(item: Record<string, unknown>): string {
  const content = Array.isArray(item.content) ? item.content : [];
  return content
    .map((part) => (part && typeof part === 'object' ? str((part as Record<string, unknown>).text) : ''))
    .join('');
}

export function captionsReducer(state: CaptionsState, event: ServerEvent | TypedCaptionAction): CaptionsState {
  switch (event.type) {
    case 'local.typed': {
      const { id, text } = event as TypedCaptionAction;
      const turn: CaptionTurn = { id, speaker: 'candidate', text, final: true, typed: true };
      return { turns: [...state.turns.filter((existing) => existing.id !== id), turn] };
    }

    case 'conversation.item.created':
    case 'conversation.item.added': {
      const item = (event.item ?? {}) as Record<string, unknown>;
      if (item.type !== 'message') return state;
      const speaker = speakerForRole(item.role);
      const id = str(item.id);
      if (!speaker || !id) return state;
      const previousId = str(event.previous_item_id) || null;
      const index = findIndex(state.turns, id);
      const existing = index === -1 ? null : state.turns[index];
      // Typed text items carry their text; audio items start empty.
      const turn: CaptionTurn = existing ?? {
        id,
        speaker,
        text: itemText(item),
        final: speaker === 'candidate' && itemText(item).length > 0,
      };
      return { turns: placeAfter(state.turns, turn, previousId) };
    }

    case 'conversation.item.input_audio_transcription.delta':
      return upsertText(state, str(event.item_id), 'candidate', (text) => text + str(event.delta), false);

    case 'conversation.item.input_audio_transcription.completed':
      return upsertText(state, str(event.item_id), 'candidate', (text) => str(event.transcript) || text, true);

    case 'conversation.item.input_audio_transcription.failed':
      return upsertText(state, str(event.item_id), 'candidate', (text) => text, true);

    case 'response.output_audio_transcript.delta':
      return upsertText(state, str(event.item_id), 'interviewer', (text) => text + str(event.delta), false);

    case 'response.output_audio_transcript.done':
      return upsertText(state, str(event.item_id), 'interviewer', (text) => str(event.transcript) || text, true);

    default:
      return state;
  }
}

/** Turns worth showing: anything with text. Empty placeholders stay hidden. */
export function visibleTurns(state: CaptionsState): CaptionTurn[] {
  return state.turns.filter((turn) => turn.text.trim().length > 0);
}

/** The transcript the server persists and analyzes, bounded by the server's own rule. */
export function toTranscript(state: CaptionsState): TranscriptTurn[] {
  return normalizeTranscript(
    visibleTurns(state).map((turn) => ({ speaker: turn.speaker, text: turn.text, ...(turn.typed && { typed: true }) })),
  );
}

export function hasCandidateSpeech(transcript: readonly TranscriptTurn[]): boolean {
  return transcript.some((turn) => turn.speaker === 'candidate' && turn.text.trim().length > 0);
}

/**
 * The server's rule for a call worth analysing (answers and the minimum
 * length), applied to the browser's clock. The browser's seconds start when
 * the call came up, the server's at mint, so this never refuses a call the
 * server would analyse by more than the connection time.
 */
export function isAnalysableCall(call: { seconds: number; transcript: readonly TranscriptTurn[] }): boolean {
  return hasAnalysableAnswers({ status: 'ended', usedSeconds: call.seconds, transcript: [...call.transcript] });
}

export interface CandidateTurnContext {
  /** The interviewer's last full turn before this answer (empty when the candidate spoke first). */
  question: string;
  answer: string;
  /** Position of the answer in the transcript the server stores. */
  turnIndex: number;
}

/** What the live coach needs about one finished candidate answer. */
export function candidateTurnContext(state: CaptionsState, id: string): CandidateTurnContext | null {
  const turns = visibleTurns(state);
  const turnIndex = turns.findIndex((turn) => turn.id === id);
  if (turnIndex === -1 || turnIndex >= VOICE_TRANSCRIPT_MAX_TURNS) return null;
  const answer = turns[turnIndex];
  if (answer.speaker !== 'candidate') return null;
  const question = turns
    .slice(0, turnIndex)
    .reverse()
    .find((turn) => turn.speaker === 'interviewer');
  return {
    question: question?.text.trim() ?? '',
    answer: answer.text.trim().slice(0, VOICE_TURN_MAX_CHARS),
    turnIndex,
  };
}
