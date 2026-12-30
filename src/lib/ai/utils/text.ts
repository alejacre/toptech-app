/**
 * Shared text helpers for AI utilities. Import-free, so Convex can bundle it.
 */

/**
 * Tokenize into lowercase words: strips punctuation but keeps letters and
 * numbers across scripts (accents, etc.) via Unicode property escapes, then
 * splits on whitespace. Shared by the WER (#3) and fluency (#2) utilities so
 * both normalize transcripts identically.
 */
export function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/** Articles, prepositions and conjunctions (es/en/fr) that carry no evidence in a claim. */
export const FRAGMENT_STOP_WORDS = new Set([
  'and',
  'con',
  'de',
  'del',
  'des',
  'el',
  'en',
  'et',
  'la',
  'las',
  'le',
  'les',
  'los',
  'of',
  'the',
  'un',
  'una',
  'y',
]);

/** Integers and decimals in `value`, with a decimal comma read as a point. */
export function numberTokens(value: string): string[] {
  return [...value.matchAll(/\b\d+(?:[.,]\d+)?\b/gu)].map((match) => match[0].replace(',', '.'));
}

/** True when both strings are at least `minimum` long and share their first `minimum` characters. */
export function sharesPrefix(first: string, second: string, minimum: number): boolean {
  if (first.length < minimum || second.length < minimum) return false;
  let commonPrefix = 0;
  while (commonPrefix < first.length && commonPrefix < second.length && first[commonPrefix] === second[commonPrefix]) {
    commonPrefix += 1;
  }
  return commonPrefix >= minimum;
}

/** Lines and sentences of `value`, trimmed, without empty entries. */
export function splitSentences(value: string): string[] {
  return value
    .split(/(?:\n+|(?<=[.!?])\s+)/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/** Escape a literal string for use inside a RegExp source. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Unicode-aware word edges for RegExp sources built with the `u` flag. An
 * ASCII `\b` fails next to accented letters ("aide à") and punctuation.
 */
export const WORD_START = String.raw`(?<![\p{L}\p{N}])`;
export const WORD_END = String.raw`(?![\p{L}\p{N}])`;

/** `literal` as a whole word (case-insensitive by default). */
export function wholeWordPattern(literal: string, flags = 'iu'): RegExp {
  return new RegExp(`${WORD_START}${escapeRegExp(literal)}${WORD_END}`, flags);
}
