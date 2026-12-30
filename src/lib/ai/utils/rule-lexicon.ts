import type { Locale } from '../../../i18n/locales';

/**
 * The wording each output rule looks for, per locale, in one place. The CV
 * Roast sanitizer, the Resume Builder sanitizer and the invariant gate used to
 * keep their own copy of each pattern, and the copies drifted (French
 * management verbs in one, Italian contract terms in another), so text one
 * sanitizer let through could fail the gate. Every pattern below is the union
 * of those copies; the sanitizers repair with the same pattern the gate
 * rejects on, so what a sanitizer leaves clean is clean for the gate too.
 *
 * Entries are RegExp sources (alternatives, already escaped); `union` joins
 * every locale's list.
 */
type Lexicon = Record<Locale, readonly string[]>;

function union(lexicon: Lexicon): string {
  return Object.values(lexicon).flat().join('|');
}

/**
 * Word edges that know accented letters (`\b` treats "é" as a non-letter, so
 * "lideré" never ended and "équipe" never started) and that keep a hyphenated
 * compound whole ("non-technical" is not "non", "user-facing" is not "user").
 */
const START = String.raw`(?<![\p{L}\p{N}_])`;
const END = String.raw`(?![\p{L}\p{N}_-])`;

function words(...alternatives: string[]): string {
  return `${START}(?:${alternatives.join('|')})${END}`;
}

/** Template instructions a model copies into its output instead of following them. */
const CONTROL_INSTRUCTIONS: Lexicon = {
  es: [
    String.raw`sustituye\s+este\s+ejemplo`,
    String.raw`reescribe\s+esta\s+secci[oó]n`,
    String.raw`usando\s+[uú]nicamente\s+hechos\s+confirmados`,
    String.raw`confirma\s+este\s+dato\s+antes\s+de\s+publicar`,
  ],
  en: [
    String.raw`replace\s+this\s+example`,
    String.raw`rewrite\s+this\s+section`,
    String.raw`using\s+only\s+confirmed\s+facts`,
    String.raw`confirm\s+this\s+detail\s+before\s+publishing`,
  ],
  fr: [String.raw`remplace\s+cet\s+exemple`, String.raw`réécris\s+cette\s+section`],
  it: [String.raw`sostituisci\s+questo\s+esempio`, String.raw`riscrivi\s+questa\s+sezione`],
};

export const CONTROL_INSTRUCTION_PATTERN = new RegExp(words(union(CONTROL_INSTRUCTIONS)), 'iu');

/** Verbs of the internal workflow (asking, confirming) that must not be aimed at the person. */
const PROCESS_VERBS: Lexicon = {
  es: ['confirmar', 'solicitar', 'preguntar', 'aclarar', 'validar'],
  en: ['confirm', 'request', 'ask', 'clarify', 'validate'],
  fr: ['confirmer', 'demander', 'clarifier', 'valider'],
  it: ['confermare', 'richiedere', 'chiarire', 'convalidare'],
};
const PENDING_CLARIFICATION: Lexicon = {
  es: [String.raw`pendiente\s+de\s+aclarar`],
  en: [String.raw`pending\s+clarification`],
  fr: [String.raw`en\s+attente\s+de\s+clarification`],
  it: [],
};
const PROCESS_SUBJECTS: Lexicon = {
  es: [String.raw`persona\s+candidata`, 'candidat[oa]', 'usuari[oa]'],
  en: ['candidate', 'user'],
  fr: ['candidat(?:e)?'],
  it: ['utente'],
};

/** A process verb and the candidate or user within one clause, in either order. */
export const INTERNAL_PROCESS_PAIR_PATTERN = new RegExp(
  `${words(union(PROCESS_VERBS), union(PENDING_CLARIFICATION))}[^.!?\n]{0,100}${words(union(PROCESS_SUBJECTS))}|${words(union(PROCESS_SUBJECTS))}[^.!?\n]{0,100}${words(union(PROCESS_VERBS))}`,
  'iu',
);

/** First-person requests for clarification aimed at the reader ("Necesito que aclares…"). */
const CLARIFICATION_REQUESTS: Lexicon = {
  es: [
    String.raw`\bnecesit(?:o|amos)\s+que\s+(?:me\s+|nos\s+)?(?:aclar|confirm|indiqu|especifiqu|expliqu|detall|dig)\w*\b`,
  ],
  en: [String.raw`\b(?:i|we)\s+need\s+you\s+to\s+(?:clarify|confirm|specify|explain|indicate|detail)\b`],
  fr: [String.raw`\bj['’]ai\s+besoin\s+que\s+(?:tu|vous)\s+(?:clarifi|confirm|précis|expliqu|indiqu)\w*\b`],
  it: [String.raw`\bho\s+bisogno\s+che\s+(?:tu\s+)?(?:chiarisc|conferm|specific|spiegh|indich)\w*\b`],
};

export const CLARIFICATION_REQUEST_PATTERN = new RegExp(union(CLARIFICATION_REQUESTS), 'iu');

/** Shorthand the Resume Builder prompt uses for the person's answers, which a tip must not echo. */
const PROCESS_SHORTHAND: Lexicon = {
  es: [
    String.raw`(?:aclara|confirma|pregunta)\s+con\s+(?:el|la)\s+usuari[oa]`,
    String.raw`informaci[oó]n\s+confirmada\s+por\s+(?:el|la)\s+usuari[oa]`,
    String.raw`(?:respuesta|dato|hecho)\s+confirmad[oa]`,
  ],
  en: [String.raw`(?:confirmed\s+answer|user-confirmed)`],
  fr: [String.raw`(?:réponse\s+confirmée|utilisateur)`],
  it: [],
};

export const INTERNAL_PROCESS_TIP_PATTERN = new RegExp(words(union(PROCESS_SHORTHAND)), 'iu');

/** Analysis text that describes the internal workflow instead of the CV. */
export function describesInternalProcess(text: string): boolean {
  return INTERNAL_PROCESS_PAIR_PATTERN.test(text) || CLARIFICATION_REQUEST_PATTERN.test(text);
}

/** A Resume Builder tip that describes the internal workflow. */
export function tipDescribesInternalProcess(text: string): boolean {
  return INTERNAL_PROCESS_TIP_PATTERN.test(text) || CLARIFICATION_REQUEST_PATTERN.test(text);
}

const MANAGEMENT_VERBS: Lexicon = {
  es: [
    String.raw`gesti(?:on[éeoó]|onando)`,
    'lider[éeoó]',
    'dirig[íioó]',
    String.raw`responsable\s+de`,
    String.raw`responsabilidad\s+(?:directa\s+)?sobre`,
    String.raw`reportes?\s+directos?`,
    String.raw`managers?\s+directos?`,
    'subordinados?',
    'empleados?',
  ],
  en: ['managed', 'led', String.raw`direct reports?`],
  fr: ['encadr(?:é|ait|er)', 'gér(?:é|ait|er)'],
  it: [],
};
const MANAGED_GROUPS: Lexicon = {
  es: ['equipos?', 'personas?', 'empleados?', 'managers?', 'subordinados?'],
  en: ['reports?'],
  fr: ['équipe'],
  it: [],
};
const NEGATIONS: Lexicon = {
  es: ['sin', String.raw`no(?:\s+he)?`],
  en: ['never', 'without'],
  fr: ['aucun(?:e)?', 'sans', 'jamais'],
  it: ['nessun[oa]?', String.raw`non\s+(?:ho|ha)`],
};
const MANAGEMENT_NOUNS: Lexicon = {
  es: [String.raw`gesti[oó]n\s+de\s+personas`, String.raw`gestionado\s+personas`, 'subordinados?'],
  en: [
    String.raw`people\s+management`,
    String.raw`managed\s+people`,
    String.raw`direct reports?`,
    'reports?',
    'managers?',
  ],
  fr: [String.raw`management\s+d['’]équipe`],
  it: [],
};
const INDIVIDUAL_CONTRIBUTOR: Lexicon = {
  es: [String.raw`contribuidor[ae]?\s+individual`],
  en: [String.raw`individual\s+contributor`],
  fr: [String.raw`contributeur\s+individuel`],
  it: [],
};

/** A claim of people in scope (teams, reports, employees managed). */
export const PEOPLE_MANAGEMENT_POSITIVE_PATTERN = new RegExp(
  `${words(union(MANAGEMENT_VERBS))}[^.!?\n]{0,80}${words(union(MANAGED_GROUPS))}`,
  'iu',
);

/** A denial of people management ("sin gestión de personas", "individual contributor"). */
export const PEOPLE_MANAGEMENT_NEGATIVE_PATTERN = new RegExp(
  `${words(union(NEGATIONS))}[^.!?\n]{0,60}${words(union(MANAGEMENT_NOUNS))}|${words(union(INDIVIDUAL_CONTRIBUTOR))}`,
  'iu',
);

/** A CV that both claims and denies people management. */
export function hasPeopleManagementConflict(text: string): boolean {
  return PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(text) && PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(text);
}

const FULL_TIME_TERMS: Lexicon = {
  es: [String.raw`contrato\s+indefinido`, String.raw`jornada\s+completa`, String.raw`tiempo\s+completo`],
  en: [String.raw`full[- ]?time`, String.raw`permanent(?:\s+contract)?`],
  fr: [String.raw`temps\s+plein`],
  it: [String.raw`tempo\s+pieno`],
};
const LIMITED_TERMS: Lexicon = {
  es: ['aut[oó]nom[oa]', String.raw`tiempo\s+parcial`, String.raw`jornada\s+parcial`],
  en: ['freelance', String.raw`part[- ]?time`],
  fr: [String.raw`temps\s+partiel`],
  it: [String.raw`tempo\s+parziale`],
};
const HOURS_PER_WEEK = String.raw`\d+\s*(?:h|horas?|hours?)\s*(?:\/|por|per)\s*(?:semana|week|semaine|settimana)`;

/** Full-time or permanent employment. */
const FULL_TIME_ARRANGEMENT_PATTERN = new RegExp(words(union(FULL_TIME_TERMS)), 'iu');

/** Freelance or part-time. */
const LIMITED_ARRANGEMENT_PATTERN = new RegExp(words(union(LIMITED_TERMS)), 'iu');
const HOURS_PER_WEEK_PATTERN = new RegExp(words(HOURS_PER_WEEK), 'iu');

/**
 * The working arrangements a text states. Weekly hours alone read as a limited
 * arrangement; next to a full-time term they are that job's hours ("full-time,
 * 40 hours per week"), not a second arrangement.
 */
export function employmentArrangements(text: string): { fullTime: boolean; limited: boolean } {
  const fullTime = FULL_TIME_ARRANGEMENT_PATTERN.test(text);
  return {
    fullTime,
    limited: LIMITED_ARRANGEMENT_PATTERN.test(text) || (!fullTime && HOURS_PER_WEEK_PATTERN.test(text)),
  };
}
