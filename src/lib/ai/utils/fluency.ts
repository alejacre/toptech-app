/**
 * Deterministic speech-fluency metrics for the mock-interview voice pipeline (#2).
 *
 * Derived purely from the hosted-Whisper transcript + word-timestamped
 * segments (#1). Claude later *interprets* these numbers as coaching — it does
 * not count them itself (Rule 5). Only meaningful when Whisper segments exist;
 * callers degrade cleanly to no fluency card otherwise.
 */

import { WORD_END, WORD_START, escapeRegExp, tokenizeWords } from './text';
import type { TranscriptSegment } from '../../validations/mock-interview';

export type { TranscriptSegment };

export interface FluencyMetrics {
  /** Total filler-word occurrences. */
  fillerCount: number;
  /** Fillers per 100 spoken words (0 when no words). */
  fillerRate: number;
  /** Spoken words per minute over the total speech duration. */
  wordsPerMinute: number;
  /** Number of inter-segment silences longer than LONG_PAUSE_SECONDS. */
  longPauses: number;
  /** Total speech duration in seconds (last segment end − first segment start). */
  durationSeconds: number;
  /** Composite 0–100 delivery score (higher = more fluent). */
  fluencyScore: number;
}

/** A pause longer than this (seconds) between segments counts as a "long pause". */
const LONG_PAUSE_SECONDS = 1.5;

/**
 * Filler words/phrases per locale, lowercased. Multi-word entries are matched
 * as consecutive tokens. Kept deliberately small and high-precision to avoid
 * flagging legitimate words.
 */
const FILLERS: Record<string, string[]> = {
  es: ['eh', 'em', 'o sea', 'osea', 'como que', 'a ver'],
  en: ['um', 'uh', 'er', 'you know', 'i mean'],
  fr: ['euh', 'ben', 'bah', 'du coup', 'en fait'],
  it: ['ehm', 'eh', 'cioè', 'insomma', 'diciamo'],
};

/**
 * Ordinary words that are fillers only in a filler position: set off by a
 * comma, ellipsis or dash, as Whisper punctuates them ("So, I led…", "it was,
 * like, huge", "Bueno, pues, …"). "este proyecto", "so that" or "I like SQL"
 * are speech, not hesitation.
 */
const SET_OFF_FILLERS: Record<string, string[]> = {
  es: ['este', 'pues', 'vale', 'bueno', 'tipo'],
  en: ['like', 'so', 'actually', 'basically'],
  fr: ['genre', 'voilà'],
  it: ['tipo', 'praticamente'],
};

const PAUSE_MARK = String.raw`(?:,|…|\.\.\.|—|–)`;

function countSetOffFiller(transcript: string, word: string): number {
  const bare = `${WORD_START}${escapeRegExp(word)}${WORD_END}`;
  // Followed by a pause mark, or after one at the end of a sentence ("…, so.").
  const pattern = new RegExp(
    String.raw`${bare}(?=\s*${PAUSE_MARK})|(?<=${PAUSE_MARK}\s*)${bare}(?=\s*(?:[.!?]|$))`,
    'giu',
  );
  return transcript.match(pattern)?.length ?? 0;
}

/** Count occurrences of a (possibly multi-word) filler in a token array. */
function countFiller(tokens: string[], filler: string): number {
  const parts = filler.split(' ');
  if (parts.length === 1) {
    return tokens.filter((t) => t === parts[0]).length;
  }
  let count = 0;
  for (let i = 0; i <= tokens.length - parts.length; i++) {
    if (parts.every((p, j) => tokens[i + j] === p)) count++;
  }
  return count;
}

/**
 * Compute fluency metrics for a transcript + its Whisper segments.
 *
 * @param transcript - Full transcript text (used for word + filler counts).
 * @param segments - Whisper segments with start/end timestamps (seconds).
 * @param locale - App locale; selects the filler dictionary (falls back to es).
 */
export function analyzeFluency(transcript: string, segments: TranscriptSegment[], locale: string): FluencyMetrics {
  const tokens = tokenizeWords(transcript);
  const wordCount = tokens.length;

  // Duration from segment timestamps; 0 if no usable segments.
  const durationSeconds = segments.length > 0 ? Math.max(0, segments[segments.length - 1].end - segments[0].start) : 0;

  // Filler counting.
  const fillerList = FILLERS[locale] ?? FILLERS.es;
  const setOffList = SET_OFF_FILLERS[locale] ?? SET_OFF_FILLERS.es;
  const fillerCount =
    fillerList.reduce((sum, f) => sum + countFiller(tokens, f), 0) +
    setOffList.reduce((sum, f) => sum + countSetOffFiller(transcript, f), 0);
  const fillerRate = wordCount > 0 ? Math.round((fillerCount / wordCount) * 1000) / 10 : 0;

  // Words per minute.
  const wordsPerMinute = durationSeconds > 0 ? Math.round((wordCount / durationSeconds) * 60) : 0;

  // Long pauses between consecutive segments.
  let longPauses = 0;
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].start - segments[i - 1].end > LONG_PAUSE_SECONDS) longPauses++;
  }

  const fluencyScore = computeFluencyScore({ fillerRate, wordsPerMinute, longPauses, durationSeconds });

  return {
    fillerCount,
    fillerRate,
    wordsPerMinute,
    longPauses,
    durationSeconds: Math.round(durationSeconds * 10) / 10,
    fluencyScore,
  };
}

/**
 * Composite 0–100 delivery score. Starts at 100 and subtracts penalties for:
 * - filler density (each filler-per-100-words above 2 costs points),
 * - pace outside the natural 110–170 wpm band,
 * - excessive long pauses.
 * Deterministic and monotonic so tests pin the behavior (Rule 9).
 */
function computeFluencyScore(input: {
  fillerRate: number;
  wordsPerMinute: number;
  longPauses: number;
  durationSeconds: number;
}): number {
  // No measurable speech → neutral 0 (caller treats fluency as unavailable).
  if (input.durationSeconds <= 0) return 0;

  let score = 100;

  // Filler penalty: tolerate up to 2 per 100 words, then −4 each (cap −40).
  const fillerExcess = Math.max(0, input.fillerRate - 2);
  score -= Math.min(40, fillerExcess * 4);

  // Pace penalty: ideal 110–170 wpm; −0.5 per wpm outside the band (cap −30).
  const wpm = input.wordsPerMinute;
  const paceDelta = wpm < 110 ? 110 - wpm : wpm > 170 ? wpm - 170 : 0;
  score -= Math.min(30, paceDelta * 0.5);

  // Pause penalty: −5 per long pause (cap −20).
  score -= Math.min(20, input.longPauses * 5);

  return Math.max(0, Math.min(100, Math.round(score)));
}
