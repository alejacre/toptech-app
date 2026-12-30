import { foldText } from '../../utils/fold-text';
import { storedUserText } from './stored-message';
/**
 * Semantic gate for the whole-interview analysis. The report quotes the
 * candidate's own words under "what was missing", so a quote the candidate
 * never said would put invented words in their mouth: those gaps are dropped,
 * and if none survives the model gets a correction round.
 */

export const CANDIDATE_LINE_PREFIX = '[C] ';
export const INTERVIEWER_LINE_PREFIX = '[I] ';
export const TRANSCRIPT_FENCE = 'INTERVIEW_TRANSCRIPT';

function normalize(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Candidate turns from the analysis user message (JSON content blocks). */
function candidateTextFromUserMessage(userMessage: string): string {
  return storedUserText(userMessage)
    .split('\n')
    .filter((line) => line.startsWith(CANDIDATE_LINE_PREFIX))
    .map((line) => line.slice(CANDIDATE_LINE_PREFIX.length))
    .join(' ');
}

/**
 * True when the quote is what the candidate said: verbatim, or its words in the
 * same order within a nearby stretch of the transcript, tolerating one word the
 * speech recognizer or the model changed. Words scattered anywhere in a long
 * interview no longer pass, which let invented quotes through.
 */
export function isGroundedQuote(quote: string, candidateText: string): boolean {
  const said = normalize(candidateText);
  const words = normalize(quote).split(' ').filter(Boolean);
  if (words.length === 0) return false;
  if (said.includes(words.join(' '))) return true;
  const content = words.filter((word) => word.length > 2);
  if (content.length === 0) return false;
  const saidWords = said.split(' ');
  const window = words.length * 2 + 4;
  // One changed word is tolerated only in longer quotes; a short quote must keep
  // every content word, in order, within the stretch.
  const tolerated = content.length >= 6 ? 1 : 0;
  // Longest in-order match of the quote's content words within each nearby
  // stretch (a small LCS), so a repeated word cannot pull the match off course.
  for (let start = 0; start < saidWords.length; start++) {
    const stretch = saidWords.slice(start, start + window);
    let previous = new Array<number>(content.length + 1).fill(0);
    for (const saidWord of stretch) {
      const current = [0];
      for (let j = 1; j <= content.length; j++) {
        current[j] = saidWord === content[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
      }
      previous = current;
    }
    if (previous[content.length] >= content.length - tolerated) return true;
  }
  return false;
}

const clampScore = (value: unknown): number =>
  Math.max(0, Math.min(100, Math.round(typeof value === 'number' && Number.isFinite(value) ? value : 0)));

export function validateVoiceInterviewAnalysis(
  input: Record<string, unknown>,
  userMessage: string,
): Record<string, unknown> {
  const candidateText = candidateTextFromUserMessage(userMessage);
  const questions = Array.isArray(input.questions) ? (input.questions as Array<Record<string, unknown>>) : [];
  if (questions.length === 0) throw new Error('questions must list every main question of the interview');

  const gaps = Array.isArray(input.gaps) ? (input.gaps as Array<{ point?: unknown; quote?: unknown }>) : [];
  const grounded = gaps.filter((gap) => typeof gap.quote === 'string' && isGroundedQuote(gap.quote, candidateText));
  if (gaps.length > 0 && grounded.length === 0) {
    throw new Error("gaps[].quote must copy the candidate's exact words from the [C] lines of the transcript");
  }

  // The free model returns "one or two notes" as a list about a third of the
  // time (model A/B, 2026-10-27); the save validator wants one string.
  const notes = Array.isArray(input.deliveryNotes)
    ? input.deliveryNotes.filter((note): note is string => typeof note === 'string' && note.trim() !== '').join(' ')
    : input.deliveryNotes;
  const { deliveryNotes: _dropped, ...rest } = input;

  return {
    ...rest,
    ...(typeof notes === 'string' && notes.trim() !== '' && { deliveryNotes: notes }),
    overallScore: clampScore(input.overallScore),
    questions: questions.map((question) => ({ ...question, score: clampScore(question.score) })),
    gaps: grounded,
  };
}
