/**
 * Single source of truth for placeholder detection shared by the invariant
 * gate (`resume-output-invariants.ts`) and the per-feature validators. The
 * copies used to drift (`LOREM IPSUM` vs `LOREM\s+IPSUM`), so any tweak must
 * land here once.
 *
 * Bare tokens are case-sensitive on purpose: a case-insensitive match would
 * treat natural language such as the Spanish "todo" or lowercase "xx" as
 * placeholders and delete legitimate sentences.
 */
const HARD_PLACEHOLDER_SOURCE = String.raw`\b(?:TBD|TODO|LOREM\s+IPSUM|PLACEHOLDER|X{2,})\b|\?{2,}`;
const BRACKET_PLACEHOLDER_SOURCE = String.raw`\{\{[^{}\n]+\}\}|\[[^\]\n]+\]`;
const PLACEHOLDER_TOKEN_SOURCE = `(?:${BRACKET_PLACEHOLDER_SOURCE}|${HARD_PLACEHOLDER_SOURCE})`;

/** Any placeholder: `{{x}}`, `[x]`, TBD/TODO/PLACEHOLDER/XX…, `??`. */
export const PLACEHOLDER_TOKEN_PATTERN = new RegExp(PLACEHOLDER_TOKEN_SOURCE, 'u');
/** Global variant for `replace`/`matchAll`. */
export const PLACEHOLDER_TOKEN_PATTERN_GLOBAL = new RegExp(PLACEHOLDER_TOKEN_SOURCE, 'gu');
/** Bare uppercase tokens and `??` only (no bracket forms). */
export const HARD_PLACEHOLDER_PATTERN = new RegExp(HARD_PLACEHOLDER_SOURCE, 'u');
/** Bracket forms only, global. */
export const BRACKET_PLACEHOLDER_PATTERN_GLOBAL = new RegExp(`(?:${BRACKET_PLACEHOLDER_SOURCE})`, 'gu');

/** `value` with every prompt-authorized placeholder removed, so only unauthorized ones remain to detect. */
export function withoutAllowedPlaceholders(value: string, placeholders: readonly string[]): string {
  return placeholders.reduce((text, placeholder) => text.split(placeholder).join(''), value);
}

/**
 * Parse a `YYYY-MM-DD` reference date (noon local, so day math never crosses a
 * midnight boundary). Returns null for missing or malformed input.
 */
export function parseReferenceDateIso(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}
