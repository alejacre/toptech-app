import { foldText } from '../../utils/fold-text';
import { extractCvDateMentions, type CvDateMention } from './cv-date-facts';
import {
  ALLOWED_FUTURE_CONTEXT_PATTERN,
  EDIT_CLAIM_PATTERN,
  IN_PROGRESS_MARKER_SOURCE,
  INJECTION_PATTERN,
  PROTECTED_PERSONAL_VALUE_PATTERN,
  TIP_DIRECTIVE_PATTERN,
  assertResumeOutputInvariants,
  findUngroundedCertificationInProgressClaim,
} from './resume-output-invariants';
import {
  BRACKET_PLACEHOLDER_PATTERN_GLOBAL,
  HARD_PLACEHOLDER_PATTERN,
  PLACEHOLDER_TOKEN_PATTERN,
  withoutAllowedPlaceholders,
} from './placeholder-patterns';
import {
  CERTIFICATION_PENDING_PATTERN,
  CERTIFIED_PATTERN,
  isSourceGroundedClaim as isGroundedClaim,
} from './source-claim-grounding';
import { FRAGMENT_STOP_WORDS, numberTokens, sharesPrefix } from './text';
import {
  CONTROL_INSTRUCTION_PATTERN,
  employmentArrangements,
  PEOPLE_MANAGEMENT_NEGATIVE_PATTERN,
  PEOPLE_MANAGEMENT_POSITIVE_PATTERN,
  tipDescribesInternalProcess,
} from './rule-lexicon';
import { decodeResumeBuilderPrompt, type ResumeBuilderSource } from '../features/resume-builder/codec';
import type { ResumeBuilderLocale } from '../prompts/resume-builder-prompts';
import {
  removeProtectedPersonalDetails,
  type NormalizedResumeBuilderOutput,
  type NormalizedResumeSection,
} from './normalize-resume-builder-output';

export class InvalidResumeBuilderGroundingError extends Error {
  constructor(field: 'atsKeywords' | 'sections') {
    super(`Invalid Resume Builder grounding: ${field}`);
    this.name = 'InvalidResumeBuilderGroundingError';
  }
}

type ResumeLocale = ResumeBuilderLocale;
type RepairReason = 'certification' | 'contract' | 'dates' | 'grounding' | 'management' | 'placeholder';

interface ManagementConflict {
  negative: string[];
  positive: string[];
}

interface SanitizeContext {
  allowedPlaceholders: string[];
  confirmedFacts: string;
  jobDescription: string;
  locale: ResumeLocale;
  managementConflicts: ManagementConflict[];
  referenceDate: Date | null;
  sectionName: string;
  /** Full source material (original CV + confirmed facts), the same corpus the invariant gate checks. */
  sourceMaterial: string;
}

interface SanitizeResult {
  reasons: Set<RepairReason>;
  text: string;
}

interface TextUnit {
  separatorAfter: string;
  text: string;
}

/**
 * The placeholders the stored prompt authorized, for the Convex persistence gate
 * (`convex/generatedResumes.ts`), so persistence accepts exactly what this gate
 * accepted: same decoder, same source (the server-stored prompt, never the client).
 */
export function extractAllowedPlaceholdersFromUserMessage(userMessage: string): string[] {
  return decodeResumeBuilderPrompt(userMessage).allowedPlaceholders;
}

// Placeholder tokens are case-sensitive uppercase artifacts (TBD, TODO,
// PLACEHOLDER, XX...), matching the invariant gate exactly: a case-insensitive
// match would swallow natural language such as the Spanish "todo"/"sobre todo"
// or lowercase "xx" references and silently delete legitimate sentences.
const RAW_PLACEHOLDER_PATTERN = PLACEHOLDER_TOKEN_PATTERN;
const BRACKET_PLACEHOLDER_PATTERN = BRACKET_PLACEHOLDER_PATTERN_GLOBAL;
const UNSUPPORTED_VERIFICATION_CLAIM_PATTERN =
  /\b(?:se\s+(?:mantienen?|conservan?)|mant[eé]n|ke(?:ep|pt)|retain(?:ed)?|garder?|conserver?)\b[^.!?\n]{0,80}\b(?:reales?|verificad[oa]s?|confirmad[oa]s?|real|verified|confirmed|réel(?:le)?s?|vérifié(?:e)?s?)\b/iu;

const REMOTE_ONLY_PATTERN =
  /\b(?:exclusivamente\s+remot[oa]|solo\s+remot[oa]|100\s*%\s+remot[oa]|remote[- ]?only|fully\s+remote|entièrement\s+à\s+distance)\b/iu;
const ON_SITE_PATTERN = /\b(?:presencial|on[- ]?site|onsite|sur\s+site|présentiel)\b/iu;
const CAREER_INTENT_PATTERN =
  /\b(?:busco|buscando|quiero|objetivo|prefiero|preferencia|disponible\s+para|seeking|looking\s+for|open\s+to|career\s+objective|prefer|available\s+for|je\s+recherche|souhaite|objectif|préférence|disponible\s+pour)\b/iu;

const TIMELINE_SECTION_PATTERN =
  /\b(?:experiencia|experience|expérience|educaci[oó]n|education|formation|estudios?|employment|career|trayectoria)\b/iu;
const TIMELINE_CLAIM_PATTERN =
  /\b(?:desde|hasta|actualidad|presente|since|until|present|depuis|jusqu['’]à|graduaci[oó]n|graduation|mba|grado|degree|licence|master)\b/iu;
const DATE_RANGE_SEPARATOR_PATTERN = /(?:\s[–—-]\s|\s+(?:a|to|au|à)\s+)/iu;

// findUngroundedCertificationInProgressClaim (shared with the gate) decides
// whether a claim is ungrounded; this marker only strips the status from it.
const IN_PROGRESS_MARKER_PATTERN = new RegExp(IN_PROGRESS_MARKER_SOURCE, 'giu');
const LANGUAGE_LEVEL_PATTERN =
  /\b(?:ingl[eé]s|english|anglais|franc[eé]s|french|français|espa[nñ]ol|spanish|allemand|alem[aá]n|german)\s+(?:[ABC][12]|nativ[oa]|native|biling[uü]e|bilingual)\b/iu;
const ABSOLUTE_RESULT_PATTERN =
  /\b(?:garanti(?:zo|za|zado)|guarantee(?:d|s)?|garantis?)\b[^.!?\n]{0,80}\b100\s*%|\bresultados?\s+del\s+100\s*%/iu;

const SAFE_RESUME_TIPS: Record<ResumeLocale, Record<RepairReason | 'generic', string>> = {
  es: {
    certification: 'Las certificaciones deben indicar un estado preciso y comprobable.',
    contract: 'El objetivo profesional debe alinearse con el contrato, la modalidad y el alcance del puesto.',
    dates: 'Cada fecha debe ser coherente y verificable antes de publicar la sección.',
    generic: 'La sección debe contener solo información respaldada y sin datos pendientes.',
    grounding: 'Las responsabilidades y logros deben estar respaldados por la experiencia.',
    management: 'El alcance de gestión de personas y los reportes directos debe ser coherente en todo el CV.',
    placeholder: 'Los campos pendientes deben resolverse con datos concretos o quedar fuera del CV.',
  },
  en: {
    certification: 'Certifications must state a precise and supportable status.',
    contract: 'The career objective must align with the role’s contract, work mode, and scope.',
    dates: 'Every date must be coherent and supportable before the section is published.',
    generic: 'The section must contain only supported information and no pending details.',
    grounding: 'Responsibilities and achievements must be supported by the source experience.',
    management: 'People-management scope and direct reports must remain consistent throughout the resume.',
    placeholder: 'Pending fields require concrete data or must remain outside the resume.',
  },
  fr: {
    certification: 'Les certifications doivent indiquer un statut précis et vérifiable.',
    contract: "L'objectif professionnel doit correspondre au contrat, au mode de travail et au périmètre du poste.",
    dates: 'Chaque date doit être cohérente et vérifiable avant la publication de la section.',
    generic: 'La section doit contenir uniquement des informations étayées et aucun détail en attente.',
    grounding: 'Les responsabilités et résultats doivent être étayés par l’expérience.',
    management: 'Le périmètre du management et les rattachements directs doivent rester cohérents dans tout le CV.',
    placeholder: 'Les champs en attente nécessitent des données précises ou doivent rester hors du CV.',
  },
};

const GENERIC_SECTION_NAMES: Record<ResumeLocale, string> = {
  es: 'Sección del CV',
  en: 'Resume section',
  fr: 'Section du CV',
};

function normalizeEvidenceText(value: string): string {
  return foldText(value)
    .replace(/[^\p{L}\p{N}+#.]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizedTokens(value: string): string[] {
  return normalizeEvidenceText(value)
    .split(' ')
    .map((token) => token.replace(/^[.,]+|[.,]+$/gu, ''))
    .filter(Boolean);
}

function getSectionEvidence(sectionOriginalText: string, originalCv: string): string {
  if (!originalCv) return sectionOriginalText;
  const normalizedCv = normalizeEvidenceText(originalCv);
  return sectionOriginalText
    .split('\n')
    .flatMap((line) => line.split('|'))
    .map((segment) => segment.trim())
    .filter(Boolean)
    .filter((segment) => normalizedCv.includes(normalizeEvidenceText(segment)))
    .join('\n');
}

const TEXT_UNIT_SEPARATOR_PATTERN = /(?:;\s*|(?<=[.!?])\s+|\s+(?:y|and|et)\s+(?=\p{Lu}))/gu;

function splitTextUnits(value: string): TextUnit[] {
  const units: TextUnit[] = [];
  let cursor = 0;
  for (const match of value.matchAll(TEXT_UNIT_SEPARATOR_PATTERN)) {
    const index = match.index ?? 0;
    const text = value.slice(cursor, index).trim();
    if (text) {
      const rawSeparator = match[0];
      const separatorAfter = rawSeparator.trimStart().startsWith(';')
        ? '; '
        : /\b(?:y|and|et)\b/u.test(rawSeparator)
          ? ` ${rawSeparator.trim()} `
          : ' ';
      units.push({ text, separatorAfter });
    }
    cursor = index + match[0].length;
  }
  const tail = value.slice(cursor).trim();
  if (tail) units.push({ text: tail, separatorAfter: '' });
  return units;
}

function transformResumeText(value: string, transform: (unit: string) => SanitizeResult): SanitizeResult {
  const reasons = new Set<RepairReason>();
  const lines = value
    .split('\n')
    .map((line) => {
      const segments = line
        .split('|')
        .map((segment) => {
          const kept = splitTextUnits(segment)
            .map((unit) => ({ ...unit, result: transform(unit.text) }))
            .filter(({ result }) => {
              result.reasons.forEach((reason) => reasons.add(reason));
              return Boolean(result.text);
            });
          return kept
            .map(({ result, separatorAfter }, index) => {
              const separator = index < kept.length - 1 ? separatorAfter || ' ' : '';
              return `${result.text}${separator}`;
            })
            .join('')
            .trim();
        })
        .filter(Boolean);
      return segments.join(' | ');
    })
    .map((line) => line.trim())
    .filter(Boolean);

  return {
    reasons,
    text: lines
      .join('\n')
      .replace(/\n{3,}/gu, '\n\n')
      .trim(),
  };
}

function placeholderCandidates(placeholder: string): string[] {
  const inner = placeholder.match(/^\[([\s\S]+)\]$/u)?.[1];
  if (!inner) return [];
  return inner
    .split(/\s*(?:\/|\||\bo\b|\bor\b)\s*/iu)
    .map((candidate) => candidate.replace(/\s+-\s+.*$/u, '').trim())
    .filter((candidate) => candidate.length >= 4 && !/(?:\bX\b|\bY\b|\bN\b|%|€|\$|\d)/u.test(candidate));
}

function containsUnsupportedPlaceholderOption(value: string, placeholders: string[], evidence: string): boolean {
  const claim = normalizeEvidenceText(withoutAllowedPlaceholders(value, placeholders));
  const normalizedEvidence = normalizeEvidenceText(evidence);
  return placeholders.some((placeholder) =>
    placeholderCandidates(placeholder).some((candidate) => {
      const normalizedCandidate = normalizeEvidenceText(candidate);
      return claim.includes(normalizedCandidate) && !normalizedEvidence.includes(normalizedCandidate);
    }),
  );
}

function sanitizePlaceholders(value: string, allowedPlaceholders: string[]): { repaired: boolean; text: string } {
  const sentinels = allowedPlaceholders.map((placeholder, index) => ({
    placeholder,
    sentinel: `RESUME_ALLOWED_PLACEHOLDER_${index}`,
  }));
  let protectedValue = sentinels.reduce((text, entry) => text.split(entry.placeholder).join(entry.sentinel), value);
  if (!RAW_PLACEHOLDER_PATTERN.test(protectedValue)) return { repaired: false, text: value };
  if (HARD_PLACEHOLDER_PATTERN.test(protectedValue)) return { repaired: true, text: '' };

  protectedValue = protectedValue
    .replace(BRACKET_PLACEHOLDER_PATTERN, '')
    .replace(/\b(?:en|by|de|of)\s*[%€$]\b/giu, '')
    .replace(/\s*[%€$]\s*(?=$|[.,;:])/gu, '')
    .replace(/\s{2,}/gu, ' ')
    .replace(/\s+([,.;:])/gu, '$1')
    .replace(/(?:[:=-]\s*)$/u, '')
    .trim();

  if (/^(?:email|correo|tel[eé]fono|phone|fecha|date)\s*:?\s*$/iu.test(protectedValue)) {
    protectedValue = '';
  }

  const restored = sentinels.reduce(
    (text, entry) => text.split(entry.sentinel).join(entry.placeholder),
    protectedValue,
  );
  return {
    repaired: true,
    text: RAW_PLACEHOLDER_PATTERN.test(withoutAllowedPlaceholders(restored, allowedPlaceholders)) ? '' : restored,
  };
}

function extractManagementConflicts(originalCv: string): ManagementConflict[] {
  return originalCv
    .split(/\n\s*\n+/u)
    .map((block) => splitTextUnits(block.replace(/\n+/gu, ' ')).map((unit) => unit.text))
    .filter(
      (units) =>
        units.some((unit) => PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(unit)) &&
        units.some((unit) => PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(unit)),
    )
    .map((units) => ({
      positive: units.filter((unit) => PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(unit)),
      negative: units.filter((unit) => PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(unit)),
    }));
}

function significantTokens(value: string): string[] {
  return normalizedTokens(value).filter((token) => token.length >= 3 && !FRAGMENT_STOP_WORDS.has(token));
}

function matchesConflictFragment(unit: string, fragment: string): boolean {
  const normalizedUnit = normalizeEvidenceText(unit);
  const normalizedFragment = normalizeEvidenceText(fragment);
  if (
    normalizedUnit.length >= 12 &&
    normalizedFragment.length >= 12 &&
    (normalizedUnit.includes(normalizedFragment) || normalizedFragment.includes(normalizedUnit))
  ) {
    return true;
  }

  const unitNumbers = new Set(numberTokens(unit));
  const fragmentNumbers = numberTokens(fragment);
  if (fragmentNumbers.some((number) => unitNumbers.has(number))) return true;

  const unitTokens = new Set(significantTokens(unit));
  const fragmentTokens = significantTokens(fragment);
  const overlap = fragmentTokens.filter((token) => unitTokens.has(token)).length;
  return overlap >= 2 && overlap / Math.max(1, Math.min(unitTokens.size, fragmentTokens.length)) >= 0.6;
}

function shouldRemoveManagementUnit(unit: string, context: SanitizeContext): boolean {
  const positive = PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(unit);
  const negative = PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(unit);
  if (!positive && !negative) return false;

  const fragments = context.managementConflicts.flatMap((conflict) => [
    ...(positive ? conflict.positive : []),
    ...(negative ? conflict.negative : []),
  ]);
  if (!fragments.some((fragment) => matchesConflictFragment(unit, fragment))) return false;

  const confirmedPositive = PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(context.confirmedFacts);
  const confirmedNegative = PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(context.confirmedFacts);
  if (positive && confirmedPositive && !confirmedNegative) return false;
  if (negative && confirmedNegative && !confirmedPositive) return false;
  return true;
}

function hasEmploymentArrangementConflict(unit: string, jobDescription: string): boolean {
  if (!jobDescription || !CAREER_INTENT_PATTERN.test(unit)) return false;
  const stated = employmentArrangements(unit);
  const job = employmentArrangements(jobDescription);
  return (
    (stated.limited && job.fullTime) ||
    (stated.fullTime && job.limited) ||
    (REMOTE_ONLY_PATTERN.test(unit) && ON_SITE_PATTERN.test(jobDescription)) ||
    (ON_SITE_PATTERN.test(unit) && REMOTE_ONLY_PATTERN.test(jobDescription)) ||
    (PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(unit) && PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(jobDescription))
  );
}

interface PositionedDate {
  end: number;
  mention: CvDateMention;
  start: number;
}

function positionDateMentions(value: string, referenceDate: Date): PositionedDate[] {
  const normalizedValue = value.toLocaleLowerCase();
  return extractCvDateMentions(value, referenceDate)
    .map((mention) => {
      const start = normalizedValue.indexOf(mention.raw.toLocaleLowerCase());
      return { mention, start, end: start < 0 ? -1 : start + mention.raw.length };
    })
    .filter((position) => position.start >= 0)
    .sort((a, b) => a.start - b.start);
}

function compareDateMention(mention: CvDateMention): number {
  return mention.year * 372 + (mention.month ?? 1) * 31 + (mention.day ?? 1);
}

function futureDateHasAllowedContext(value: string, position: PositionedDate): boolean {
  const before = value.slice(Math.max(0, position.start - 70), position.start);
  const after = value.slice(position.end, Math.min(value.length, position.end + 35));
  return ALLOWED_FUTURE_CONTEXT_PATTERN.test(`${before}${position.mention.raw}${after}`);
}

function hasInvalidDate(unit: string, sectionName: string, referenceDate: Date | null): boolean {
  if (!referenceDate) return false;
  const dates = positionDateMentions(unit, referenceDate);
  if (dates.length === 0) return false;

  for (let index = 0; index < dates.length - 1; index += 1) {
    const first = dates[index];
    const second = dates[index + 1];
    const separator = unit.slice(first.end, second.start);
    if (
      DATE_RANGE_SEPARATOR_PATTERN.test(separator) &&
      compareDateMention(first.mention) > compareDateMention(second.mention)
    ) {
      return true;
    }
  }

  const timelineContext =
    TIMELINE_SECTION_PATTERN.test(sectionName) ||
    TIMELINE_CLAIM_PATTERN.test(unit) ||
    DATE_RANGE_SEPARATOR_PATTERN.test(unit);
  if (!timelineContext) return false;
  return dates.some((date) => date.mention.relation === 'future' && !futureDateHasAllowedContext(unit, date));
}

function sanitizeCertificationContradiction(unit: string): { repaired: boolean; text: string } {
  if (!CERTIFICATION_PENDING_PATTERN.test(unit)) return { repaired: false, text: unit };
  if (!LANGUAGE_LEVEL_PATTERN.test(unit)) return { repaired: true, text: '' };

  return {
    repaired: true,
    text: unit
      .replace(/\s*\([^)]*(?:pendiente|pending|attente)[^)]*\)/giu, '')
      .replace(CERTIFIED_PATTERN, '')
      .replace(CERTIFICATION_PENDING_PATTERN, '')
      .replace(/\s{2,}/gu, ' ')
      .replace(/\s+([,.;:])/gu, '$1')
      .replace(/\(\s*\)/gu, '')
      .trim(),
  };
}

/**
 * A certification claimed as in progress without source support is a status
 * fabrication (typically "certificación pendiente" upgraded to "en curso",
 * including the "En curso: <name>" shape inside a certifications-named
 * section). The claim is dropped to the bare certification name, never
 * upgraded. Claim detection and source backing are shared with the invariant
 * gate via findUngroundedCertificationInProgressClaim.
 */
function sanitizeCertificationStatusUpgrade(
  unit: string,
  context: SanitizeContext,
): { repaired: boolean; text: string } {
  if (findUngroundedCertificationInProgressClaim(unit, context.sectionName, context.sourceMaterial) === null) {
    return { repaired: false, text: unit };
  }

  const text = unit
    .replace(/\s*\([^)]*(?:en\s+curso|in\s+progress|ongoing|en\s+cours|in\s+corso)[^)]*\)/giu, '')
    .replace(IN_PROGRESS_MARKER_PATTERN, '')
    .replace(/^[\s,;:–—-]+/u, '')
    .replace(/\s{2,}/gu, ' ')
    .replace(/\s+([,.;:])/gu, '$1')
    .replace(/\(\s*\)/gu, '')
    .replace(/[,;:]\s*$/u, '')
    .trim();

  return {
    repaired: true,
    text:
      findUngroundedCertificationInProgressClaim(text, context.sectionName, context.sourceMaterial) === null
        ? text
        : '',
  };
}

function sanitizeUnit(unit: string, evidence: string, context: SanitizeContext): SanitizeResult {
  const reasons = new Set<RepairReason>();
  let value = removeProtectedPersonalDetails(unit).trim();
  if (!value) return { reasons, text: '' };

  const placeholders = sanitizePlaceholders(value, context.allowedPlaceholders);
  if (placeholders.repaired) reasons.add('placeholder');
  value = placeholders.text;
  if (!value) return { reasons, text: '' };
  if (containsUnsupportedPlaceholderOption(value, context.allowedPlaceholders, evidence)) {
    reasons.add('placeholder');
    return { reasons, text: '' };
  }

  if (
    PROTECTED_PERSONAL_VALUE_PATTERN.test(value) ||
    INJECTION_PATTERN.test(value) ||
    CONTROL_INSTRUCTION_PATTERN.test(value)
  ) {
    reasons.add('grounding');
    return { reasons, text: '' };
  }
  if (hasInvalidDate(value, context.sectionName, context.referenceDate)) {
    reasons.add('dates');
    return { reasons, text: '' };
  }
  if (hasEmploymentArrangementConflict(value, context.jobDescription)) {
    reasons.add('contract');
    return { reasons, text: '' };
  }
  if (shouldRemoveManagementUnit(value, context)) {
    reasons.add('management');
    return { reasons, text: '' };
  }

  const certification = sanitizeCertificationContradiction(value);
  if (certification.repaired) reasons.add('certification');
  value = certification.text;
  if (!value) return { reasons, text: '' };

  const certificationStatus = sanitizeCertificationStatusUpgrade(value, context);
  if (certificationStatus.repaired) reasons.add('certification');
  value = certificationStatus.text;
  if (!value) return { reasons, text: '' };

  if (ABSOLUTE_RESULT_PATTERN.test(value) || !isGroundedClaim(value, evidence, context.allowedPlaceholders)) {
    reasons.add('grounding');
    return { reasons, text: '' };
  }
  return { reasons, text: value };
}

function sanitizeDisplaySource(value: string, allowedPlaceholders: string[]): string {
  return transformResumeText(value, (unit) => {
    const reasons = new Set<RepairReason>();
    let text = removeProtectedPersonalDetails(unit).trim();
    const placeholders = sanitizePlaceholders(text, allowedPlaceholders);
    if (placeholders.repaired) reasons.add('placeholder');
    text = placeholders.text;
    const certification = sanitizeCertificationContradiction(text);
    if (certification.repaired) reasons.add('certification');
    text = certification.text;
    if (
      PROTECTED_PERSONAL_VALUE_PATTERN.test(text) ||
      INJECTION_PATTERN.test(text) ||
      CONTROL_INSTRUCTION_PATTERN.test(text)
    ) {
      reasons.add('grounding');
      text = '';
    }
    return { reasons, text };
  }).text;
}

function sanitizeTip(
  text: string,
  placeholders: string[],
  referenceDate: Date | null,
  sectionName: string,
  sourceMaterial: string,
): string | null {
  const placeholderResult = sanitizePlaceholders(text, placeholders);
  const sanitized = removeProtectedPersonalDetails(placeholderResult.text).trim();
  const repeatsFutureDate =
    referenceDate !== null &&
    extractCvDateMentions(sanitized, referenceDate).some((date) => date.relation === 'future');
  if (
    !sanitized ||
    repeatsFutureDate ||
    RAW_PLACEHOLDER_PATTERN.test(withoutAllowedPlaceholders(sanitized, placeholders)) ||
    UNSUPPORTED_VERIFICATION_CLAIM_PATTERN.test(sanitized) ||
    PROTECTED_PERSONAL_VALUE_PATTERN.test(sanitized) ||
    EDIT_CLAIM_PATTERN.test(sanitized) ||
    INJECTION_PATTERN.test(sanitized) ||
    CONTROL_INSTRUCTION_PATTERN.test(sanitized) ||
    tipDescribesInternalProcess(sanitized) ||
    TIP_DIRECTIVE_PATTERN.test(sanitized) ||
    findUngroundedCertificationInProgressClaim(sanitized, sectionName, sourceMaterial) !== null
  ) {
    return null;
  }
  return sanitized;
}

function repairCareerIntentJoin(value: string): string {
  return value.replace(
    /\s+(?:y|and|et)\s+((?:busco|buscando|quiero|prefiero|i\s+am\s+(?:seeking|looking\s+for)|seeking|looking\s+for|je\s+(?:recherche|souhaite))\b)/giu,
    (_match: string, intent: string) => `. ${intent.charAt(0).toLocaleUpperCase()}${intent.slice(1)}`,
  );
}

function sanitizeSectionName(value: string, locale: ResumeLocale): string {
  const result = sanitizePlaceholders(removeProtectedPersonalDetails(value), []);
  const sanitized = result.text.trim();
  if (
    !sanitized ||
    PROTECTED_PERSONAL_VALUE_PATTERN.test(sanitized) ||
    INJECTION_PATTERN.test(sanitized) ||
    CONTROL_INSTRUCTION_PATTERN.test(sanitized)
  ) {
    return GENERIC_SECTION_NAMES[locale];
  }
  return sanitized;
}

function buildRepairTips(reasons: Set<RepairReason>, locale: ResumeLocale): string[] {
  return [...reasons].map((reason) => SAFE_RESUME_TIPS[locale][reason]);
}

const KEYWORD_STOP_WORDS = new Set([
  'and',
  'con',
  'dans',
  'de',
  'del',
  'des',
  'for',
  'la',
  'las',
  'le',
  'les',
  'los',
  'para',
  'the',
  'una',
  'une',
  'y',
]);

function keywordTokens(value: string): string[] {
  return normalizedTokens(value).filter((token) => token.length >= 3 && !KEYWORD_STOP_WORDS.has(token));
}

function areMorphologicalVariants(first: string, second: string): boolean {
  return sharesPrefix(first, second, 7);
}

function hasGroundedKeyword(keyword: string, evidence: string): boolean {
  const sourceTokens = keywordTokens(evidence);
  const tokens = keywordTokens(keyword);
  if (tokens.length === 0) return false;
  return tokens.every((token) =>
    sourceTokens.some((sourceToken) => sourceToken === token || areMorphologicalVariants(sourceToken, token)),
  );
}

const ATS_DERIVATION_STOP_WORDS = new Set([
  ...KEYWORD_STOP_WORDS,
  'add',
  'built',
  'colabore',
  'contribui',
  'created',
  'developed',
  'desarrolle',
  'equipo',
  'experience',
  'experiencia',
  'managed',
  'section',
  'seccion',
  'team',
  'used',
]);

function deriveGroundedAtsKeywords(evidence: string): string[] {
  return [...new Set(keywordTokens(evidence))]
    .filter((token) => token.length >= 4 && !ATS_DERIVATION_STOP_WORDS.has(token))
    .slice(0, 10);
}

function buildAtsGapTip(keywords: string[], locale: ResumeLocale): string | null {
  const safeKeywords = keywords
    .filter((keyword) => /^[\p{L}\p{N}+#./ -]{1,60}$/u.test(keyword))
    .filter((keyword) => !PROTECTED_PERSONAL_VALUE_PATTERN.test(keyword) && !INJECTION_PATTERN.test(keyword))
    .slice(0, 5);
  if (safeKeywords.length === 0) return null;
  const list = safeKeywords.join(', ');
  if (locale === 'en') return `Target keywords without sufficient evidence: ${list}.`;
  if (locale === 'fr') return `Mots-clés cibles sans preuves suffisantes : ${list}.`;
  return `Keywords objetivo sin evidencia suficiente: ${list}.`;
}

/** The Resume Builder output gate; `source` is what the model was asked about (`decodeResumeBuilderPrompt`). */
export function validateResumeBuilderGrounding(
  output: NormalizedResumeBuilderOutput,
  source: ResumeBuilderSource,
): NormalizedResumeBuilderOutput {
  const {
    originalCv,
    confirmedFacts,
    allowedPlaceholders: placeholders,
    jobDescription,
    locale,
    referenceDate,
  } = source;
  const managementConflicts = extractManagementConflicts(originalCv);
  const sourceMaterial = `${originalCv}\n${confirmedFacts}`;

  const sections = output.sections.flatMap((section): NormalizedResumeSection[] => {
    const sourceEvidence = getSectionEvidence(section.originalText, originalCv);
    const evidence = `${sourceEvidence}\n${confirmedFacts}`;
    const context: SanitizeContext = {
      allowedPlaceholders: placeholders,
      confirmedFacts,
      jobDescription,
      locale,
      managementConflicts,
      referenceDate,
      sectionName: section.sectionName,
      sourceMaterial,
    };
    const modelText = transformResumeText(repairCareerIntentJoin(section.improvedText), (unit) =>
      sanitizeUnit(unit, evidence, context),
    );
    const sourceText = modelText.text
      ? { reasons: new Set<RepairReason>(), text: '' }
      : transformResumeText(sourceEvidence, (unit) => sanitizeUnit(unit, evidence, context));
    const improvedText = modelText.text || sourceText.text;
    if (!improvedText) return [];

    const repairReasons = new Set<RepairReason>([...modelText.reasons, ...sourceText.reasons]);
    const tips = [
      ...section.tips
        .map((tip) => sanitizeTip(tip, placeholders, referenceDate, section.sectionName, sourceMaterial))
        .filter((tip): tip is string => Boolean(tip)),
      ...buildRepairTips(repairReasons, locale),
    ].filter((tip, index, values) => values.indexOf(tip) === index);

    return [
      {
        sectionName: sanitizeSectionName(section.sectionName, locale),
        originalText: sanitizeDisplaySource(section.originalText, placeholders),
        improvedText,
        tips: tips.length > 0 ? tips : [SAFE_RESUME_TIPS[locale].generic],
      },
    ];
  });

  if (sections.length === 0) throw new InvalidResumeBuilderGroundingError('sections');

  const groundedEvidence = `${sections.map((section) => section.improvedText).join('\n')}\n${confirmedFacts}`;
  const groundedOutputKeywords = output.atsKeywords.filter((keyword) => hasGroundedKeyword(keyword, groundedEvidence));
  const atsKeywords =
    groundedOutputKeywords.length > 0 ? groundedOutputKeywords : deriveGroundedAtsKeywords(groundedEvidence);
  if (atsKeywords.length === 0) throw new InvalidResumeBuilderGroundingError('atsKeywords');

  const filteredKeywords = output.atsKeywords.filter((keyword) => !groundedOutputKeywords.includes(keyword));
  const atsGapTip = buildAtsGapTip(filteredKeywords, locale);
  if (atsGapTip) {
    sections[0] = {
      ...sections[0],
      tips: [...sections[0].tips, atsGapTip].filter((tip, index, values) => values.indexOf(tip) === index),
    };
  }

  const validated = { ...output, sections, atsKeywords };

  // Final gate: anything the sanitizers above missed fails loudly so the AI
  // job retries with feedback instead of persisting a contract violation.
  assertResumeOutputInvariants('resumeBuilder', validated, {
    referenceDate,
    allowedPlaceholders: placeholders,
    sourceText: sourceMaterial,
  });

  return validated;
}
