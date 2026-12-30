import type { Locale } from '../../../i18n/locales';

/**
 * Function words that are frequent in one app language and rare in the other
 * three. Words shared across languages ("la", "de", "en", "que", "con", "una",
 * "il", "in") are left out on purpose: they would make a Spanish posting look
 * French or Italian. Tech jargon is English everywhere, so it is not counted.
 */
const words = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/));

const MARKERS: Record<Locale, ReadonlySet<string>> = {
  es: words(`
    el los las del y por para como años experiencia
    buscamos equipo empresa puesto conocimientos también nuestro nuestra muy trabajar ofrecemos
  `),
  en: words(`
    the and of to with for you we our is
    are will experience team skills role your on at looking work
  `),
  fr: words(`
    le les et des du pour avec vous nous est
    sur dans expérience équipe poste au aux vos notre compétences recherchons
  `),
  it: words(`
    di che gli della delle per sono nel nella esperienza
    lavoro azienda ruolo siamo cerchiamo e dei alla competenze offriamo
  `),
};

const LOCALES = Object.keys(MARKERS) as Locale[];

/** Below this many marker hits the text is too short to call. */
const MIN_HITS = 5;
/** The winner needs this many times the runner-up's hits, or the text is mixed. */
const MIN_RATIO = 2;

/**
 * Best guess at which app language a job posting is written in, or null when
 * there is no posting, it is too short, it is in another language, or it mixes
 * two languages closely enough that a guess would be a coin flip.
 */
export function detectTextLanguage(text: string | undefined | null): Locale | null {
  if (!text) return null;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const hits = Object.fromEntries(LOCALES.map((locale) => [locale, 0])) as Record<Locale, number>;
  for (const word of words) {
    for (const locale of LOCALES) {
      if (MARKERS[locale].has(word)) hits[locale] += 1;
    }
  }
  const [first, second] = [...LOCALES].sort((a, b) => hits[b] - hits[a]);
  if (hits[first] < MIN_HITS) return null;
  if (hits[first] < hits[second] * MIN_RATIO) return null;
  // Postings in Spain, France or Italy often keep English section headers and
  // bullet lists ("Requirements", "What you will do"). When another app
  // language is clearly present too, English is not a safe call: fall back.
  if (first === 'en' && hits[second] >= MIN_HITS) return null;
  return first;
}
