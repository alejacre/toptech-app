// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';

function stringEntries(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => stringEntries(child, path ? `${path}.${key}` : key));
}

// English words with a plain Spanish equivalent (reclutador, palabras clave,
// opinión, tu búsqueda, hoja de ruta, consejos...). Product names (CV Roast,
// Brand Boost, Salary Radar, Mock Interview, Career Drop) and loanwords in the
// DLE (email, chat, bot) are not listed.
const ENGLISH_WORDS =
  /(?<!\p{L})(?:recruiters?|keywords?|feedback|dashboard|roadmap|tips|inbox|networking|quick wins?|headhunters?|skills?|checklist|tracker|storytelling|setup|login|onboarding|company fit|benchmarks?|rewrites?|referral|wishlist|headline|bullets?|accountability|cover letters)(?!\p{L})/iu;

// Lowercase product words are the English noun, not the brand name (CV Roast, Mock Interview).
const LOWERCASE_ENGLISH = /(?<!\p{L})(?:roast|mock interview|cover letters?)(?!\p{L})/u;
// "una Cover Letter" uses the brand as a common noun: Spanish says "carta de presentación".
const COVER_LETTER_NOUN = /(?<!\p{L})(?:una|la|las|tu|tus|otra) cover letters?(?!\p{L})/iu;

// Admin screens are internal, testimonials are quotes, and the MCP prompt is
// written for an agent, so their wording stays as is.
const EXEMPT = [/^admin\./, /^adminNavigation\./, /^landing\.social\.testimonials\./, /^shell\.mcp\.prompt$/];

// ICU placeholders such as {rewrites} or {keyword} are variable names, not copy.
const PLACEHOLDER = /\{\s*\w+\s*\}/g;

describe('Spanish copy', () => {
  it('uses plain Spanish words instead of English ones', () => {
    const offenders = stringEntries(es, '')
      .filter(([path]) => !EXEMPT.some((pattern) => pattern.test(path)))
      .filter(([, text]) => {
        const copy = text.replace(PLACEHOLDER, '');
        return ENGLISH_WORDS.test(copy) || LOWERCASE_ENGLISH.test(copy) || COVER_LETTER_NOUN.test(copy);
      })
      .map(([path, text]) => `${path}: ${text}`);

    expect(offenders).toEqual([]);
  });
});
