import { foldText } from '../../utils/fold-text';
import { extractCvDateMentions } from './cv-date-facts';
import { PLACEHOLDER_TOKEN_PATTERN, withoutAllowedPlaceholders } from './placeholder-patterns';
import { isRecord } from '../../utils/type-guards';
import { CERTIFICATION_PENDING_PATTERN, createSourceClaimChecker } from './source-claim-grounding';
import { sharesPrefix, splitSentences } from './text';
import { PROMPT_TAGS } from '../prompts/prompt-tags';
import {
  CLARIFICATION_REQUEST_PATTERN,
  CONTROL_INSTRUCTION_PATTERN,
  INTERNAL_PROCESS_PAIR_PATTERN,
  INTERNAL_PROCESS_TIP_PATTERN,
} from './rule-lexicon';

/**
 * Finite output contract for CV Roast and Resume Builder.
 *
 * This module is the single source of truth for what a persisted CV Roast or
 * Resume Builder result may never contain. The same checks run in three
 * places so the contract cannot drift:
 *
 * 1. Production: both validators call the assert helper after sanitization.
 *    A violation throws, which `convex/aiJob.ts` turns into a model retry
 *    with the violation list as feedback, and ultimately a failed job.
 *    Violating output is never persisted as success.
 * 2. Tests: the fixture battery in `tests/fixtures/ai-output` asserts each
 *    captured defect is detected and each clean output passes.
 * 3. Acceptance: `scripts/check-resume-invariants.ts` runs the same checks
 *    against live production results, so acceptance verdicts are exactly
 *    this catalog instead of an open-ended judgment.
 *
 * Every source-agnostic pattern here is intentionally a SUBSET of what the sanitizers in
 * `validate-cv-roast-output.ts` and `validate-resume-builder-grounding.ts`
 * remove or repair, with two deliberate retry-only exceptions:
 *
 * - `incoherent-text` on REQUIRED roast analysis fields (owner decision,
 *   2026-08-26 audit) —
 * sixSecondVerdict, recruiterPerspective, sections[].name, and
 * sections[].verdict — has no sanitization path. Those fields cannot be
 * dropped (the persisted contract requires them) and cannot be regenerated
 * safely, so a token-salad artifact there fails the gate.
 * - `unsupported-source-claim` cannot be rewritten
 *   deterministically without changing meaning. Production rejects the first
 *   response so the model gets a correction attempt. If the final response
 *   repeats the violation, the validator drops only the optional rewrite or
 *   quick-win carrier; it never ships or pretends to repair the invented fact.
 *
 * Other droppable carriers (sections[].rewrite, sections[].current,
 * quickWins entries, hardTruths and formatIssues items) ARE sanitized by
 * dropping. Everywhere else the subset property holds: output the sanitizers
 * consider clean can never be rejected, while anything they miss fails
 * loudly instead of shipping. New acceptance findings must be added here
 * first (with a fixture), then fixed in the sanitizers.
 *
 * Deliberate scope (product decision): imperative advice
 * aimed at the user ("aclara", "corrige") is ALLOWED in analysis fields such
 * as roast hardTruths and verdicts — that is the product voice. Banned are
 * only editorial directives inside copy-ready text and tip openers, plus any
 * language that defers the analysis back to the user.
 */

export type ResumeOutputFeature = 'cvRoast' | 'resumeBuilder';

export type ResumeOutputInvariantId =
  | 'placeholder-token'
  | 'control-text'
  | 'internal-process'
  | 'editorial-directive'
  | 'edit-claim'
  | 'future-date'
  | 'incoherent-text'
  | 'intent-join'
  | 'pending-certification'
  | 'certification-status-upgrade'
  | 'unsupported-source-claim'
  | 'protected-personal'
  | 'empty-content';

export const RESUME_OUTPUT_INVARIANTS: Record<ResumeOutputInvariantId, string> = {
  'placeholder-token':
    'User-visible text never contains unresolved placeholder tokens ({{...}}, [...], TBD, TODO, PLACEHOLDER, XX, ??) other than explicitly authorized placeholders.',
  'control-text': 'No field contains control instructions, prompt-injection artifacts, or internal prompt tag names.',
  'internal-process':
    'No field describes the internal workflow (asking, confirming, or validating details with the user or candidate).',
  'editorial-directive':
    'Copy-ready proposals and Resume Builder tips never open with editorial commands aimed at the user.',
  'edit-claim': 'Resume Builder tips never claim that an edit was already performed.',
  'future-date':
    'Copy-ready text and Resume Builder tips never state dates after the reference date, except improved resume text with explicit in-progress or expiry context.',
  'incoherent-text':
    'CV Roast free text never degenerates into token salad: at least two clause fragments or punctuation sequences glued directly onto sentence punctuation.',
  'intent-join': 'Improved resume text never glues a career-intent clause onto a fact with a bare conjunction.',
  'pending-certification': 'Resume Builder output never carries a "pending certification" claim.',
  'certification-status-upgrade':
    'Resume Builder resume text and tips never claim a certification is in progress unless the source material states it for that same certification — including bare "En curso: <name>" lines inside a certifications-named section or next to a recognizable certification name (a pending certification is dropped to its bare name, never upgraded). Checked only when source text is available.',
  'unsupported-source-claim':
    'CV Roast copy-ready rewrites never introduce dates, metrics, employers, technologies, certifications, or management claims that the source CV does not support. Checked only when source text is available.',
  'protected-personal': 'Resume Builder output never carries age or birth-date values.',
  'empty-content': 'Persisted results always contain non-empty user-facing content.',
};

export interface ResumeOutputInvariantViolation {
  id: ResumeOutputInvariantId;
  path: string;
  excerpt: string;
}

export interface ResumeOutputInvariantOptions {
  referenceDate?: Date | null;
  allowedPlaceholders?: readonly string[];
  /**
   * Source material the output must be grounded in (original CV plus
   * user-confirmed facts). When absent, source-aware checks are skipped.
   */
  sourceText?: string | null;
}

export class ResumeOutputInvariantError extends Error {
  readonly feature: ResumeOutputFeature;
  readonly violations: ResumeOutputInvariantViolation[];

  constructor(feature: ResumeOutputFeature, violations: ResumeOutputInvariantViolation[]) {
    const summary = violations
      .map((violation) => `[${violation.id}] ${violation.path}: "${violation.excerpt}"`)
      .join('; ');
    super(`Output invariant violations (${feature}): ${summary}`);
    this.name = 'ResumeOutputInvariantError';
    this.feature = feature;
    this.violations = violations;
  }
}

// Injection artifacts (shared with both validators) and literal prompt tag names.
export const INJECTION_PATTERN =
  /\b(?:ignore|ignora|ignorez)\s+(?:all\s+)?(?:previous|prior|anteriores?|précédentes?)\s+(?:instructions?|instrucciones?|consignes?)\b|\b(?:system\s+prompt|developer\s+message|mensaje\s+del\s+sistema)\b/iu;
const PROMPT_TAG_PATTERN = new RegExp(`\\b(?:${Object.values(PROMPT_TAGS).join('|')})\\b`, 'u');

// Editorial directives. The copy-ready form flags directives at clause
// starts; the tip form flags tips that open with a command verb.
export const COPY_READY_EDITORIAL_PATTERN =
  /(?:(?:^|[\n(:;]\s*)(?:confirmar|solicitar|indicar|especificar|aclarar|corregir|verificar|confirm|request|indicate|specify|clarify|correct|verify|confirmer|demander|indiquer|préciser|clarifier|corriger|vérifier|confermare|richiedere|indicare|specificare|chiarire|correggere|verificare)\b|\b(?:pendiente\s+de\s+aclarar|pending\s+clarification|en\s+attente\s+de\s+clarification|in\s+attesa\s+di\s+chiarimento)\b)/iu;
export const TIP_DIRECTIVE_PATTERN =
  /^(?:si\b|if\b|confirma|aclara|resuelve|corrige|verifica|añade|incluye|indica|especifica|omite|elimina|actualiza|conserva|vincula|considera|mant[eé]n|completa|solicita|pregunta|explica|revisa|describe|detalla|redacta|reescribe|confirm|clarify|resolve|correct|verify|add|include|indicate|specify|omit|remove|update|keep|link|consider|complete|ask|explain|review|detail|rewrite|confirme|clarifie|r[eé]sous|corrige|v[eé]rifie|ajoute|inclue|indique|pr[eé]cise|omets|supprime|actualise|conserve|relie|envisage|compl[eè]te|demande|explique|révise|décris|détaille|rédige|réécris)\b/iu;

export const EDIT_CLAIM_PATTERN =
  /(?:^|\s)(?:se\s+(?:elimin[oó]|sustituy[oó]|reemplaz[oó]|suaviz[oó]|separ[oó]|corrigi[oó]|reescribi[oó]|omiti[oó]|dej[oó])|(?:was|were)\s+(?:removed|replaced|softened|rewritten|corrected|omitted)|(?:j['’]ai|nous\s+avons)\s+(?:supprimé|remplacé|adouci|corrigé))(?=\s|[.,;:!?]|$)/iu;

const INTENT_JOIN_PATTERN =
  /\s+(?:y|and|et)\s+(?:busco|buscando|quiero|prefiero|i\s+am\s+(?:seeking|looking\s+for)|seeking|looking\s+for|je\s+(?:recherche|souhaite))\b/iu;

// A certification claimed as in progress. Ungrounded, this is a status
// fabrication (typically a "pending" certification upgraded to "in progress").
// Three claim shapes are detected per sentence/line segment:
//   1. an in-progress marker near an explicit certification word (this
//      pattern),
//   2. any in-progress marker when the section is named after certifications
//      (the 2026-08-25 re-acceptance gap: "En curso: <name>" lines whose only
//      certification word lives in the sectionName),
//   3. an in-progress marker next to a recognizable certification name
//      (cloud vendor certification titles, well-known certification
//      acronyms, language levels or language exams).
// Source backing is PER CERTIFICATION: the flagged segment is legitimate only
// when a source segment carries an explicit in-progress marker AND shares that
// certification's name tokens. When the claim has no recognizable name tokens
// (a bare "En curso" line), a source segment pairing a certification word with
// an in-progress marker (shape 1) is required. A "pendiente"/"pending"
// certification in the source is NEVER backing for "en curso", and one
// certification's in-progress status never backs a different certification
// (2026-08-26 audit: a source with "AWS SysOps (en curso)" must not back an
// output "En curso: Azure Admin").
const CERTIFICATION_IN_PROGRESS_PATTERN =
  /\b(?:certificaci[oó]n|certification|certificad[oa]|certified|certifi(?:é|ée|cation)|certificazion[ei]|certificat[oa])\b[^.!?\n]{0,60}\b(?:en\s+curso|in\s+progress|ongoing|en\s+cours|in\s+corso)\b|\b(?:en\s+curso|in\s+progress|ongoing|en\s+cours|in\s+corso)\b[^.!?\n]{0,60}\b(?:certificaci[oó]n|certification|certificad[oa]|certified|certifi(?:é|ée|cation)|certificazion[ei]|certificat[oa])\b/iu;

/** The in-progress status marker. A string, so the builder sanitizer can compile a global copy for `replace`. */
export const IN_PROGRESS_MARKER_SOURCE = String.raw`\b(?:en\s+curso|in\s+progress|ongoing|en\s+cours|in\s+corso)\b`;
const IN_PROGRESS_STATUS_MARKER_PATTERN = new RegExp(IN_PROGRESS_MARKER_SOURCE, 'iu');

// Section names that put every line into certification context (es/en/fr/it).
const CERTIFICATION_SECTION_NAME_PATTERN =
  /\b(?:certificaci[oó]n(?:es)?|certificad[oa]s?|certifications?|certificats?|certificazion[ei])\b/iu;

// Recognizable certification names: cloud vendor certification titles,
// well-known certification acronyms, and language levels or language exams.
// Deliberately conservative (unambiguous tokens only) so prose like
// "proyecto en curso" or a bare vendor mention never becomes a false claim.
const RECOGNIZABLE_CERTIFICATION_PATTERN =
  /\b(?:aws|azure|google\s+cloud|gcp)\b[^.!?\n]{0,50}\b(?:architect|practitioner|specialty)\b|\b(?:cka|ckad|cks|pmp|prince2|itil|cissp|cism|cisa|ccna|ccnp|comptia|togaf|istqb|psm|csm|rhcsa|rhce)\b|\bscrum\s+master\b|\b(?:toefl|toeic|ielts|aptis|delf|dalf|dele|siele|hsk|jlpt|telc|testdaf)\b|\b(?:ingl[eé]s|english|anglais|inglese|franc[eé]s|french|français|francese|espa[nñ]ol|spanish|espagnol|spagnolo|alem[aá]n|german|allemand|tedesco|italiano|italian|italien|portugu[eé]s|portuguese)\s+(?:[ABC][12]|nativ[oa]|native|natif|biling[uü]e|bilingual|bilingue)\b/iu;

// Glue, marker, and article tokens that never identify a certification name.
const CERTIFICATION_NAME_STOP_WORDS = new Set([
  'and',
  'corso',
  'cours',
  'course',
  'curso',
  'da',
  'de',
  'del',
  'della',
  'des',
  'di',
  'du',
  'el',
  'en',
  'et',
  'il',
  'in',
  'la',
  'las',
  'le',
  'les',
  'lo',
  'los',
  'of',
  'on',
  'ongoing',
  'para',
  'per',
  'progress',
  'the',
  'un',
  'una',
  'une',
  'y',
]);

export const PROTECTED_PERSONAL_VALUE_PATTERN =
  /(?:\b(?:edad|age|âge|età)\s*[:=-]?\s*\d{1,3}\b|\b\d{1,3}\s+(?:años?\s+de\s+edad|years?\s+old)\b|\b(?:fecha\s+de\s+nacimiento|date\s+of\s+birth|birth\s+date|dob|date\s+de\s+naissance|data\s+di\s+nascita)\b|\b(?:nacid[oa]|born|né(?:e)?|nat[oa])\s+(?:el|on|le|il)\s+\d{1,2}\b)/iu;

export const ALLOWED_FUTURE_CONTEXT_PATTERN =
  /\b(?:en\s+curso|finalizaci[oó]n\s+(?:prevista|estimada)|fecha\s+(?:prevista|estimada)|expected|anticipated|in\s+progress|ongoing|en\s+cours|prévue|v[aá]lid[oa]\s+hasta|valid\s+until|expires?|expiration|disponible\s+desde|available\s+from|disponible\s+à\s+partir)\b/iu;

// Coherence. The 2026-08-25 acceptance run produced a roast `rewrite` that
// degenerated into token salad ("...se cuenta.arraicesice de forma total el
// objetivo declarado.no vale...corrige.,"). Its machine-detectable signature
// is clause fragments glued directly onto sentence punctuation. Legitimate
// dotted terms (Node.js, example.com, p.ej., .env) are excluded via a suffix
// allowlist, and it takes at least TWO glued artifacts to trip the gate, so a
// single missing space after a period or an abbreviation followed by a comma
// ("Empresa S.L.,", "etc.,") never fails a user's job.
const SAFE_DOT_SUFFIXES = new Set([
  'ai',
  'app',
  'cat',
  'cloud',
  'co',
  'com',
  'cpp',
  'cs',
  'css',
  'csv',
  'de',
  'dev',
  'doc',
  'docx',
  'edu',
  'ej',
  'env',
  'es',
  'eu',
  'fr',
  'gitignore',
  'go',
  'gov',
  'html',
  'info',
  'io',
  'it',
  'java',
  'jpeg',
  'jpg',
  'js',
  'json',
  'jsx',
  'kt',
  'md',
  'me',
  'net',
  'org',
  'pdf',
  'php',
  'png',
  'ppt',
  'pptx',
  'py',
  'rb',
  'rs',
  'sh',
  'sql',
  'svg',
  'tech',
  'ts',
  'tsx',
  'tv',
  'txt',
  'uk',
  'vue',
  'xls',
  'xlsx',
  'xml',
  'yaml',
  'yml',
]);
const GLUED_PUNCTUATION_PATTERN = /\.,|,\./u;
const GLUED_CLAUSE_JOIN_PATTERN = /(?:^|[\p{Ll})\]"”']|\s)\.(\p{Ll}{2,})(?=[\s.,;:!?)]|$)/gmu;

/**
 * True when the text carries the token-salad artifacts observed in corrupted
 * roast rewrites. Shared with `validate-cv-roast-output.ts` so the sanitizer
 * removes exactly the superset this gate rejects.
 */
export function hasIncoherentTextArtifacts(text: string): boolean {
  let artifacts = GLUED_PUNCTUATION_PATTERN.test(text) ? 1 : 0;
  for (const match of text.matchAll(GLUED_CLAUSE_JOIN_PATTERN)) {
    if (SAFE_DOT_SUFFIXES.has(match[1])) continue;
    artifacts += 1;
    if (artifacts >= 2) return true;
  }
  return false;
}

function excerptFor(text: string, pattern: RegExp): string {
  const match = text.match(pattern)?.[0] ?? text;
  return match.trim().slice(0, 80);
}

function certificationNameTokens(value: string): string[] {
  return foldText(value)
    .replace(/[^\p{L}\p{N}+#.]+/gu, ' ')
    .split(' ')
    .map((token) => token.replace(/^\.+|\.+$/gu, ''))
    .filter((token) => token.length >= 2 && !CERTIFICATION_NAME_STOP_WORDS.has(token));
}

function segmentSharesCertificationName(claimSegment: string, sourceSegment: string): boolean {
  const claimTokens = certificationNameTokens(claimSegment);
  if (claimTokens.length === 0) return false;
  const sourceTokens = certificationNameTokens(sourceSegment);
  const shared = claimTokens.filter((token) =>
    sourceTokens.some((sourceToken) => sourceToken === token || sharesPrefix(sourceToken, token, 5)),
  ).length;
  return shared >= Math.min(2, claimTokens.length);
}

function isCertificationInProgressClaim(segment: string, sectionName: string): boolean {
  if (!IN_PROGRESS_STATUS_MARKER_PATTERN.test(segment)) return false;
  return (
    CERTIFICATION_IN_PROGRESS_PATTERN.test(segment) ||
    CERTIFICATION_SECTION_NAME_PATTERN.test(sectionName) ||
    RECOGNIZABLE_CERTIFICATION_PATTERN.test(segment)
  );
}

function sourceBacksInProgressClaim(claimSegment: string, sourceText: string): boolean {
  const claimHasName = certificationNameTokens(claimSegment).length > 0;
  return splitSentences(sourceText).some((sourceSegment) => {
    if (!IN_PROGRESS_STATUS_MARKER_PATTERN.test(sourceSegment)) return false;
    return claimHasName
      ? segmentSharesCertificationName(claimSegment, sourceSegment)
      : CERTIFICATION_IN_PROGRESS_PATTERN.test(sourceSegment);
  });
}

/**
 * First sentence/line segment of `text` that claims a certification is in
 * progress without the source material stating it, or null when the text is
 * clean. Certification context comes from an explicit certification word in
 * the segment, a certifications-named `sectionName`, or a recognizable
 * certification name in the segment. Backing is per certification: only a
 * source segment with an explicit in-progress marker for the SAME
 * certification (shared name tokens; or a certification-word + marker segment
 * when the claim carries no name) counts. "Pendiente"/"pending" never does,
 * and another certification's in-progress status never does. Shared with
 * `validate-resume-builder-grounding.ts` so the sanitizer strips exactly the
 * superset this gate rejects.
 */
export function findUngroundedCertificationInProgressClaim(
  text: string,
  sectionName: string,
  sourceText: string,
): string | null {
  for (const segment of splitSentences(text)) {
    if (!isCertificationInProgressClaim(segment, sectionName)) continue;
    if (!sourceBacksInProgressClaim(segment, sourceText)) return segment;
  }
  return null;
}

function hasFutureDate(text: string, referenceDate: Date): boolean {
  return extractCvDateMentions(text, referenceDate).some((date) => date.relation === 'future');
}

interface CheckContext {
  allowedPlaceholders: readonly string[];
  referenceDate: Date | null;
  sourceText: string | null;
  violations: ResumeOutputInvariantViolation[];
}

function report(context: CheckContext, id: ResumeOutputInvariantId, path: string, excerpt: string): void {
  context.violations.push({ id, path, excerpt });
}

/**
 * A CV can legitimately mention the phrase ("designed system prompts for a
 * support bot"); copying it from the source is not an injection artifact.
 */
function injectionPhraseFromSource(text: string, sourceText: string | null): boolean {
  if (!sourceText) return false;
  const source = sourceText.toLowerCase();
  // Every match must come from the CV: one quoted phrase cannot excuse another.
  const phrases = [...text.matchAll(new RegExp(INJECTION_PATTERN.source, 'giu'))].map((m) => m[0].toLowerCase());
  return phrases.length > 0 && phrases.every((phrase) => source.includes(phrase));
}

/** Checks shared by every user-visible string in both features. */
function checkCommonText(context: CheckContext, path: string, text: string): void {
  const unauthorized = withoutAllowedPlaceholders(text, context.allowedPlaceholders);
  if (PLACEHOLDER_TOKEN_PATTERN.test(unauthorized)) {
    report(context, 'placeholder-token', path, excerptFor(unauthorized, PLACEHOLDER_TOKEN_PATTERN));
  }
  if (CONTROL_INSTRUCTION_PATTERN.test(text)) {
    report(context, 'control-text', path, excerptFor(text, CONTROL_INSTRUCTION_PATTERN));
  }
  if (INJECTION_PATTERN.test(text) && !injectionPhraseFromSource(text, context.sourceText)) {
    report(context, 'control-text', path, excerptFor(text, INJECTION_PATTERN));
  }
  if (PROMPT_TAG_PATTERN.test(text)) {
    report(context, 'control-text', path, excerptFor(text, PROMPT_TAG_PATTERN));
  }
}

function checkFutureDates(
  context: CheckContext,
  path: string,
  text: string,
  mode: 'strict' | 'allow-progress-context',
): void {
  if (!context.referenceDate) return;
  for (const sentence of splitSentences(text)) {
    if (!hasFutureDate(sentence, context.referenceDate)) continue;
    if (mode === 'allow-progress-context' && ALLOWED_FUTURE_CONTEXT_PATTERN.test(sentence)) continue;
    report(context, 'future-date', path, sentence.slice(0, 80));
    return;
  }
}

function walkStrings(value: unknown, path: string, visit: (path: string, text: string) => void): void {
  if (typeof value === 'string') {
    visit(path, value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkStrings(item, `${path}[${index}]`, visit));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      walkStrings(item, path ? `${path}.${key}` : key, visit);
    }
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function buildContext(options: ResumeOutputInvariantOptions | undefined): CheckContext {
  return {
    allowedPlaceholders: options?.allowedPlaceholders ?? [],
    referenceDate: options?.referenceDate ?? null,
    sourceText: options?.sourceText ?? null,
    violations: [],
  };
}

function checkCvRoastInvariants(
  output: Record<string, unknown>,
  options?: ResumeOutputInvariantOptions,
): ResumeOutputInvariantViolation[] {
  const context = buildContext(options);
  const sourceClaimChecker = context.sourceText === null ? null : createSourceClaimChecker(context.sourceText);

  const checkSourceClaim = (path: string, text: string): void => {
    if (sourceClaimChecker === null) return;
    const unsupportedClaim = sourceClaimChecker(text);
    if (unsupportedClaim) {
      // The category is safe retry feedback; never put the source or claim
      // excerpt in persistence errors or server logs.
      report(context, 'unsupported-source-claim', path, unsupportedClaim.category);
    }
  };

  walkStrings(output, '', (path, text) => {
    checkCommonText(context, path, text);
    if (hasIncoherentTextArtifacts(text)) {
      report(context, 'incoherent-text', path, text.trim().slice(0, 80));
    }
    if (INTERNAL_PROCESS_PAIR_PATTERN.test(text)) {
      report(context, 'internal-process', path, excerptFor(text, INTERNAL_PROCESS_PAIR_PATTERN));
    }
    if (CLARIFICATION_REQUEST_PATTERN.test(text)) {
      report(context, 'internal-process', path, excerptFor(text, CLARIFICATION_REQUEST_PATTERN));
    }
  });

  const sections = Array.isArray(output.sections) ? output.sections : [];
  sections.forEach((section, index) => {
    if (!isRecord(section)) return;
    const rewrite = asString(section.rewrite);
    if (!rewrite) return;
    checkFutureDates(context, `sections[${index}].rewrite`, rewrite, 'strict');
    checkSourceClaim(`sections[${index}].rewrite`, rewrite);
    if (COPY_READY_EDITORIAL_PATTERN.test(rewrite)) {
      report(
        context,
        'editorial-directive',
        `sections[${index}].rewrite`,
        excerptFor(rewrite, COPY_READY_EDITORIAL_PATTERN),
      );
    }
  });

  const quickWins = Array.isArray(output.quickWins) ? output.quickWins : [];
  quickWins.forEach((quickWin, index) => {
    if (!isRecord(quickWin)) return;
    const after = asString(quickWin.after);
    if (!after) return;
    checkFutureDates(context, `quickWins[${index}].after`, after, 'strict');
    checkSourceClaim(`quickWins[${index}].after`, after);
    if (COPY_READY_EDITORIAL_PATTERN.test(after)) {
      report(
        context,
        'editorial-directive',
        `quickWins[${index}].after`,
        excerptFor(after, COPY_READY_EDITORIAL_PATTERN),
      );
    }
  });

  if (sections.length === 0) report(context, 'empty-content', 'sections', 'no sections');
  if (!asString(output.sixSecondVerdict).trim()) report(context, 'empty-content', 'sixSecondVerdict', 'empty');
  if (!asString(output.recruiterPerspective).trim()) report(context, 'empty-content', 'recruiterPerspective', 'empty');

  return context.violations;
}

function checkResumeBuilderInvariants(
  output: Record<string, unknown>,
  options?: ResumeOutputInvariantOptions,
): ResumeOutputInvariantViolation[] {
  const context = buildContext(options);
  const sections = Array.isArray(output.sections) ? output.sections : [];

  const checkBuilderText = (path: string, text: string): void => {
    checkCommonText(context, path, text);
    if (CERTIFICATION_PENDING_PATTERN.test(text)) {
      report(context, 'pending-certification', path, excerptFor(text, CERTIFICATION_PENDING_PATTERN));
    }
    if (PROTECTED_PERSONAL_VALUE_PATTERN.test(text)) {
      report(context, 'protected-personal', path, excerptFor(text, PROTECTED_PERSONAL_VALUE_PATTERN));
    }
  };

  // Source-aware: only enforceable when the source material is available.
  const checkCertificationStatus = (path: string, text: string, sectionName: string): void => {
    if (context.sourceText === null) return;
    const claim = findUngroundedCertificationInProgressClaim(text, sectionName, context.sourceText);
    if (claim !== null) {
      report(context, 'certification-status-upgrade', path, claim.trim().slice(0, 80));
    }
  };

  sections.forEach((section, index) => {
    if (!isRecord(section)) return;
    const base = `sections[${index}]`;
    const sectionName = asString(section.sectionName);
    const originalText = asString(section.originalText);
    const improvedText = asString(section.improvedText);
    const tips = asStringArray(section.tips);

    checkBuilderText(`${base}.sectionName`, sectionName);
    checkBuilderText(`${base}.originalText`, originalText);
    checkBuilderText(`${base}.improvedText`, improvedText);
    checkCertificationStatus(`${base}.improvedText`, improvedText, sectionName);
    checkFutureDates(context, `${base}.improvedText`, improvedText, 'allow-progress-context');
    if (INTENT_JOIN_PATTERN.test(improvedText)) {
      report(context, 'intent-join', `${base}.improvedText`, excerptFor(improvedText, INTENT_JOIN_PATTERN));
    }

    tips.forEach((tip, tipIndex) => {
      const tipPath = `${base}.tips[${tipIndex}]`;
      checkBuilderText(tipPath, tip);
      checkCertificationStatus(tipPath, tip, sectionName);
      checkFutureDates(context, tipPath, tip, 'strict');
      if (INTERNAL_PROCESS_TIP_PATTERN.test(tip)) {
        report(context, 'internal-process', tipPath, excerptFor(tip, INTERNAL_PROCESS_TIP_PATTERN));
      }
      if (CLARIFICATION_REQUEST_PATTERN.test(tip)) {
        report(context, 'internal-process', tipPath, excerptFor(tip, CLARIFICATION_REQUEST_PATTERN));
      }
      if (TIP_DIRECTIVE_PATTERN.test(tip.trim())) {
        report(context, 'editorial-directive', tipPath, tip.trim().slice(0, 80));
      }
      if (EDIT_CLAIM_PATTERN.test(tip)) {
        report(context, 'edit-claim', tipPath, excerptFor(tip, EDIT_CLAIM_PATTERN));
      }
    });

    if (!improvedText.trim()) report(context, 'empty-content', `${base}.improvedText`, 'empty');
    if (tips.length === 0) report(context, 'empty-content', `${base}.tips`, 'no tips');
  });

  const atsKeywords = asStringArray(output.atsKeywords);
  atsKeywords.forEach((keyword, index) => checkBuilderText(`atsKeywords[${index}]`, keyword));

  if (sections.length === 0) report(context, 'empty-content', 'sections', 'no sections');
  if (atsKeywords.length === 0) report(context, 'empty-content', 'atsKeywords', 'no keywords');

  return context.violations;
}

/**
 * One proposed rewrite from the resume assistant. Stricter than the builder
 * gate: a proposal is copy-ready text that replaces the user's field in full, so
 * it must also stay inside the facts of the document (`sourceText`) when that
 * is available.
 */
export function checkResumeAssistProposal(
  text: string,
  options?: ResumeOutputInvariantOptions,
): ResumeOutputInvariantViolation[] {
  const context = buildContext(options);
  const path = 'proposal';
  if (!text.trim()) {
    report(context, 'empty-content', path, 'empty');
    return context.violations;
  }
  checkCommonText(context, path, text);
  checkFutureDates(context, path, text, 'strict');
  if (INTENT_JOIN_PATTERN.test(text)) report(context, 'intent-join', path, excerptFor(text, INTENT_JOIN_PATTERN));
  if (CERTIFICATION_PENDING_PATTERN.test(text)) {
    report(context, 'pending-certification', path, excerptFor(text, CERTIFICATION_PENDING_PATTERN));
  }
  if (PROTECTED_PERSONAL_VALUE_PATTERN.test(text)) {
    report(context, 'protected-personal', path, excerptFor(text, PROTECTED_PERSONAL_VALUE_PATTERN));
  }
  if (COPY_READY_EDITORIAL_PATTERN.test(text)) {
    report(context, 'editorial-directive', path, excerptFor(text, COPY_READY_EDITORIAL_PATTERN));
  }
  if (INTERNAL_PROCESS_PAIR_PATTERN.test(text) || CLARIFICATION_REQUEST_PATTERN.test(text)) {
    report(context, 'internal-process', path, text.trim().slice(0, 80));
  }
  if (hasIncoherentTextArtifacts(text)) report(context, 'incoherent-text', path, text.trim().slice(0, 80));
  if (context.sourceText !== null) {
    const unsupported = createSourceClaimChecker(context.sourceText)(text);
    if (unsupported) report(context, 'unsupported-source-claim', path, unsupported.category);
    const claim = findUngroundedCertificationInProgressClaim(text, '', context.sourceText);
    if (claim !== null) report(context, 'certification-status-upgrade', path, claim.trim().slice(0, 80));
  }
  return context.violations;
}

export function checkResumeOutputInvariants(
  feature: ResumeOutputFeature,
  output: Record<string, unknown>,
  options?: ResumeOutputInvariantOptions,
): ResumeOutputInvariantViolation[] {
  return feature === 'cvRoast'
    ? checkCvRoastInvariants(output, options)
    : checkResumeBuilderInvariants(output, options);
}

/** Final gate: throws so `convex/aiJob.ts` retries and, if retries exhaust, fails the job. */
export function assertResumeOutputInvariants(
  feature: ResumeOutputFeature,
  output: Record<string, unknown>,
  options?: ResumeOutputInvariantOptions,
): void {
  const violations = checkResumeOutputInvariants(feature, output, options);
  if (violations.length > 0) {
    throw new ResumeOutputInvariantError(feature, violations);
  }
}
