import { foldText } from '../../utils/fold-text';
import { extractCvDateMentions, type CvDateMention } from './cv-date-facts';
import { withoutAllowedPlaceholders } from './placeholder-patterns';
import { FRAGMENT_STOP_WORDS, numberTokens, sharesPrefix } from './text';

type UnsupportedSourceClaimCategory = 'certification' | 'date' | 'employer' | 'management' | 'metric' | 'technology';

export interface UnsupportedSourceClaim {
  category: UnsupportedSourceClaimCategory;
}

export const CERTIFIED_PATTERN =
  /\b(?:certificad[oa]|certified|certifié(?:e)?|titulaire\s+d['’]une\s+certification)\b/iu;
export const CERTIFICATION_PENDING_PATTERN =
  /\b(?:certificaci[oó]n\s+pendiente|certification\s+pending|pending\s+certification|certification\s+en\s+attente)\b/iu;
const SOURCE_LEADERSHIP_CLAIM_PATTERN =
  /\b(?:lider(?:é|ó|o|aba|ando|ar|azgo)?|leadership|dirig(?:í|ió|ir|iendo|é|er|eant)?|encabec(?:é|ó|ar)?|encadr(?:é|er|ant)?|supervis(?:é|ó|ar|ed|e|ing)?|gestion(?:é|ó|ar|ando)? (?:un |el |al |d['’])?(?:equipo|équipe)|mentoric(?:é|ó|ar)?|mentored|managed|spearheaded|headed|led)\b/iu;
const SOURCE_NARRATIVE_CLAIM_PATTERN =
  /\b(?:built|coordinat|created|deployed|develop|directed|implemented|increased|led|managed|reduced|trabaj|coordin|cre[ée]|desarroll|despleg|dirig|gestion|implant|lider|réalis|déploy|gér)\w*/iu;

const SOURCE_GUARDED_CLAIMS = [
  /\b(?:owned|ownership|propietari[oa]|responsable integral|end-to-end|de bout en bout)\b/iu,
  /\b(?:strateg(?:y|ic(?:al)?s?)|estrat[eé]g(?:ia|ic[oa]s?)|stratég(?:ie|iques?))\b/iu,
  /\b(?:architecture|arquitectura|architecture logicielle)\b/iu,
  /\b(?:technical direction|dirección técnica|direction technique)\b/iu,
  /\b(?:influenc(?:e|ed|ing)|influ(?:í|yó|ir|yendo)|influenc(?:é|er|ant))\b/iu,
  /\b(?:alignment|alineaci[oó]n|alignement)\b/iu,
  /\b(?:roadmap|hoja de ruta|feuille de route)\b/iu,
  /\b(?:code quality|software quality|calidad de (?:código|software)|qualité du (?:code|logiciel))\b/iu,
  /\b(?:test coverage|testing|cobertura de (?:tests|pruebas)|tests? automatizados?|couverture de tests?)\b/iu,
  /\b(?:product requirements?|business requirements?|requisitos? (?:de producto|de negocio)|exigences? (?:produit|métier))\b/iu,
  /\b(?:stakeholder management|gestión de stakeholders|gestion des parties prenantes)\b/iu,
];

const SOURCE_KNOWN_PRODUCT_TOKENS = new Set([
  'aws',
  'azure',
  'cka',
  'gcp',
  'java',
  'javascript',
  'kubernetes',
  'next.js',
  'node.js',
  'python',
  'react',
  'salesforce',
  'sap',
  'sql',
  'typescript',
]);

function normalizeEvidenceText(value: string): string {
  return (
    // `Amazon's` / `Amazon’s` is the employer `Amazon`, not a two-word entity.
    foldText(value.replace(/(\p{L})['’]s\b/gu, '$1'))
      .replace(/[^\p{L}\p{N}+#.]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
  );
}

function normalizedTokens(value: string): string[] {
  return normalizeEvidenceText(value)
    .split(' ')
    .map((token) => token.replace(/^[.,]+|[.,]+$/gu, ''))
    .filter(Boolean);
}

function significantTokens(value: string): string[] {
  return normalizedTokens(value).filter((token) => token.length >= 3 && !FRAGMENT_STOP_WORDS.has(token));
}

function namedClaimTokens(rawUnit: string): string[] {
  const unit = foldLegalEntitySuffixes(rawUnit);
  const narrative = SOURCE_NARRATIVE_CLAIM_PATTERN.test(unit);
  return [...unit.matchAll(/\b[\p{Lu}][\p{L}\p{N}.+#-]{1,}\b/gu)]
    .filter((match) => {
      const token = match[0];
      const normalized = normalizeEvidenceText(token);
      const isFirstToken = (match.index ?? 0) === unit.search(/\S/u);
      const isAcronym = /^(?:[\p{Lu}\d]{2,}|[\p{Lu}]\d)$/u.test(token);
      const isMixedProduct = /[\p{Ll}].*[\p{Lu}]|[.+#]/u.test(token);
      return isAcronym || isMixedProduct || SOURCE_KNOWN_PRODUCT_TOKENS.has(normalized) || (narrative && !isFirstToken);
    })
    .map((match) => match[0]);
}

/**
 * A named token compared against a token set must itself be split the way the
 * set was built: `Coca-Cola` normalizes to `coca cola`, and the joined string is
 * never a member. Sub-tokens of one or two characters (the `s` of a possessive,
 * a lone initial) carry no evidence and are dropped.
 */
function namedClaimSubTokens(token: string): string[] {
  return normalizedTokens(token).filter((subToken) => subToken.length >= 2);
}

function namedClaimsAreGrounded(unit: string, evidence: string): boolean {
  const evidenceTokens = new Set(normalizedTokens(evidence));
  return namedClaimTokens(unit)
    .flatMap(namedClaimSubTokens)
    .every((token) => evidenceTokens.has(token));
}

function certificationClaimIsGrounded(unit: string, evidence: string): boolean {
  if (!CERTIFIED_PATTERN.test(unit)) return true;
  const entityTokens = namedClaimTokens(unit).map((token) => normalizeEvidenceText(token));
  if (entityTokens.length === 0) return CERTIFIED_PATTERN.test(evidence);

  return evidence
    .split('\n')
    .flatMap((line) => line.split('|'))
    .flatMap((segment) => splitClaimSegments(segment))
    .filter((sourceUnit) => {
      const sourceTokens = new Set(normalizedTokens(sourceUnit));
      return entityTokens.every((token) => sourceTokens.has(token));
    })
    .some((sourceUnit) => CERTIFIED_PATTERN.test(sourceUnit) && !CERTIFICATION_PENDING_PATTERN.test(sourceUnit));
}

function nonNarrativeClaimIsGrounded(unit: string, evidence: string): boolean {
  if (SOURCE_NARRATIVE_CLAIM_PATTERN.test(unit)) return true;
  const claimTokens = significantTokens(unit);
  if (claimTokens.length === 0) return true;
  const sourceTokens = significantTokens(evidence);
  return claimTokens.some((token) =>
    sourceTokens.some((sourceToken) => sourceToken === token || sharesPrefix(sourceToken, token, 5)),
  );
}

/**
 * The Resume Builder's existing lexical grounding predicate, extracted so CV
 * Roast can reuse the same conservative treatment of numbers, named entities,
 * certifications, leadership, and guarded responsibility claims.
 */
export function isSourceGroundedClaim(
  unit: string,
  evidence: string,
  allowedPlaceholders: readonly string[] = [],
): boolean {
  const claim = withoutAllowedPlaceholders(unit, allowedPlaceholders);
  if (SOURCE_LEADERSHIP_CLAIM_PATTERN.test(claim) && !SOURCE_LEADERSHIP_CLAIM_PATTERN.test(evidence)) {
    return false;
  }
  if (!certificationClaimIsGrounded(claim, evidence)) return false;

  const sourceNumbers = new Set(numberTokens(evidence));
  if (
    !numberTokens(claim).every((number) => sourceNumbers.has(number)) ||
    !namedClaimsAreGrounded(claim, evidence) ||
    !nonNarrativeClaimIsGrounded(claim, evidence)
  ) {
    return false;
  }
  return !SOURCE_GUARDED_CLAIMS.some((pattern) => pattern.test(claim) && !pattern.test(evidence));
}

const DATE_COMPARISON_REFERENCE = new Date('2000-01-01T12:00:00');
const ONGOING_STATUS_PATTERN =
  /\b(?:actualidad|actualmente|currently|en\s+curso|in\s+progress|ongoing|en\s+cours|in\s+corso|current\s+(?:job|position|role))\b|(?:[-–—]|\b(?:desde|hasta|since|to|au|à)\b)\s*(?:present|presente|actualidad)\b/iu;
const CERTIFICATION_MARKER_PATTERN =
  /\b(?:certificaci[oó]n(?:es)?|certification|certifications|certificad[oa]|certified|certifi(?:é|ée|cation)|certificazion[ei]|certificat[oa])\b/iu;
const RECOGNIZABLE_CERTIFICATION_PATTERN =
  /\b(?:pmp|prince2|itil|cissp|cism|cisa|ccna|ccnp|comptia|togaf|istqb|psm|csm|cka|ckad|cks|rhcsa|rhce)\b|\bscrum\s+master\b|\b(?:aws|azure|google\s+cloud|gcp)\b[^.!?\n]{0,50}\b(?:architect|practitioner|specialty|administrator|engineer|developer)\b|\b(?:toefl|toeic|ielts|aptis|delf|dalf|dele|siele|hsk|jlpt|telc|testdaf)\b/iu;
const POSITIVE_MANAGEMENT_PATTERN =
  /(?:\b(?:managed|led|supervis(?:ed|ing)?|mentored|gestion(?:é|ó|ando|ar)?|lider(?:é|ó|ando|ar)?|dirig(?:í|ió|iendo|ir)?|supervis(?:é|ó|ando|ar)?|responsable\s+de|responsibility\s+for)\b[^.!?\n]{0,80}\b(?:team|teams|people|employees|engineers|reports|managers|equipo|equipos|personas|empleados|ingenieros|reportes|subordinados|équipe|personnes)\b|\b(?:leadership|liderazgo)\b[^.!?\n]{0,40}\b(?:team|teams|people|equipo|equipos|personas)\b|\b(?:engineering|people|product|operations)\s+manager\b|\b(?:head\s+of|director(?:a)?\s+de)\b|\b\d+\s+(?:direct\s+reports?|reportes?\s+directos?)\b)/iu;
const NEGATIVE_MANAGEMENT_PATTERN =
  /\b(?:sin|no\s+(?:he\s+)?|never|without|aucun(?:e)?|sans|jamais|non)\b[^.!?\n]{0,70}\b(?:gesti[oó]n\s+de\s+personas|gestionado\s+personas|people\s+management|managed\s+people|management\s+d['’]équipe|subordinados?|direct\s+reports?|reports?|managers?)\b|\b(?:contribuidor[ae]?\s+individual|individual\s+contributor|contributeur\s+individuel)\b/iu;

const TECHNOLOGY_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: 'aws', pattern: /\b(?:aws|amazon\s+web\s+services)\b/iu },
  { id: 'azure', pattern: /\b(?:azure|microsoft\s+azure)\b/iu },
  { id: 'gcp', pattern: /\b(?:gcp|google\s+cloud(?:\s+platform)?)\b/iu },
  { id: 'java', pattern: /\bjava\b/iu },
  { id: 'javascript', pattern: /\bjavascript\b/iu },
  { id: 'node.js', pattern: /\bnode(?:\.js|js)\b/iu },
  { id: 'next.js', pattern: /\bnext(?:\.js|js)\b/iu },
  { id: 'typescript', pattern: /\btypescript\b/iu },
  { id: 'python', pattern: /\bpython\b/iu },
  { id: 'react', pattern: /\breact(?:\.js|js)?\b/iu },
  { id: 'sql', pattern: /\bsql\b/iu },
  { id: 'postgresql', pattern: /\bpostgres(?:ql)?\b/iu },
  { id: 'mysql', pattern: /\bmysql\b/iu },
  { id: 'mongodb', pattern: /\bmongodb\b/iu },
  { id: 'docker', pattern: /\bdocker\b/iu },
  { id: 'kubernetes', pattern: /\b(?:kubernetes|k8s)\b/iu },
  { id: 'terraform', pattern: /\bterraform\b/iu },
  { id: 'kafka', pattern: /\b(?:apache\s+)?kafka\b/iu },
  { id: 'spark', pattern: /\b(?:apache\s+)?spark\b/iu },
  { id: 'snowflake', pattern: /\bsnowflake\b/iu },
  { id: 'databricks', pattern: /\bdatabricks\b/iu },
  { id: 'salesforce', pattern: /\bsalesforce\b/iu },
  { id: 'sap', pattern: /\bsap\b/iu },
];

const EMPLOYER_SUFFIX_TOKENS = new Set([
  'company',
  'corp',
  'corporation',
  'empresa',
  'gmbh',
  'inc',
  'llc',
  'ltd',
  'plc',
  's.a',
  's.l',
  'sa',
  'sarl',
  'sas',
  'scoop',
  'sl',
  'slu',
  'sau',
  'spa',
  'srl',
  'bv',
  'nv',
]);
const MONTH_NAME_TOKENS = new Set([
  'abril',
  'agosto',
  'april',
  'august',
  'december',
  'diciembre',
  'enero',
  'febrero',
  'february',
  'january',
  'julio',
  'july',
  'junio',
  'june',
  'march',
  'marzo',
  'mayo',
  'may',
  'november',
  'noviembre',
  'october',
  'octubre',
  'september',
  'septiembre',
]);

const CERTIFICATION_NAME_STOP_WORDS = new Set([
  ...FRAGMENT_STOP_WORDS,
  'achieved',
  // Section labels and status words, in every shipped locale. A claim that adds
  // the label (`Certificaciones: dbt Fundamentals`) must still match a source
  // segment that only carries the bare name, because splitClaimSegments puts a
  // heading and its items in different segments.
  'certificacion',
  'certificaciones',
  'certificat',
  'certificate',
  'certificates',
  'certificati',
  'certificato',
  'certification',
  'certifications',
  'certificazione',
  'certificazioni',
  'certifiee',
  'certifiees',
  'corsi',
  'corso',
  'progreso',
  'certificada',
  'certificado',
  'certified',
  'completed',
  'cours',
  'curso',
  'desde',
  'earned',
  'from',
  'in',
  'ongoing',
  'obtuve',
  'progress',
  'since',
]);

function splitClaimSegments(value: string): string[] {
  return value
    .split(/(?:\n+|;\s*|(?<=[.!?])\s+|\s+(?:y|and|et)\s+(?=\p{Lu}))/u)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function dateClaimIsSupported(claim: CvDateMention, sourceDates: CvDateMention[]): boolean {
  return sourceDates.some((source) => {
    if (source.year !== claim.year) return false;
    if (claim.month !== undefined && source.month !== claim.month) return false;
    if (claim.day !== undefined && source.day !== claim.day) return false;
    return true;
  });
}

function technologyIds(value: string): string[] {
  return TECHNOLOGY_PATTERNS.filter(({ pattern }) => pattern.test(value)).map(({ id }) => id);
}

function certificationNameTokens(value: string): string[] {
  return significantTokens(value).filter(
    (token) => !CERTIFICATION_NAME_STOP_WORDS.has(token) && !MONTH_NAME_TOKENS.has(token) && !/^\d/u.test(token),
  );
}

function isCertificationClaim(value: string): boolean {
  return CERTIFICATION_MARKER_PATTERN.test(value) || RECOGNIZABLE_CERTIFICATION_PATTERN.test(value);
}

/** `CERTIFICACIONES`, `Certifications`, `Certificazioni`, ... on a line of its own. */
const CERTIFICATION_SECTION_HEADING_PATTERN =
  /^\W*(?:certificaci[oó]n(?:es)?|certificados?|certifications?|certificats?|certificazioni?|certificati)\W*$/iu;

/**
 * A certification is grounded when the CV names it. CVs list them as bare names
 * under a `CERTIFICACIONES` heading, and splitClaimSegments puts the heading and
 * each item in different segments, so a segment carrying only the name does not
 * itself read as a certification claim. Accept those items by looking back for
 * the heading; without this, adding the label to a rewrite
 * (`Certificaciones: dbt Fundamentals`) was unprovable even though the CV said it.
 */
function sourceBacksCertificationClaim(claim: string, sourceSegments: string[]): boolean {
  const claimTokens = certificationNameTokens(claim);
  const claimsCertifiedStatus = CERTIFIED_PATTERN.test(claim);
  const claimsOngoingStatus = ONGOING_STATUS_PATTERN.test(claim);
  const inCertificationSection = sourceSegments.map((segment, index) => {
    if (CERTIFICATION_SECTION_HEADING_PATTERN.test(segment)) return false;
    for (let back = index - 1; back >= 0; back--) {
      if (CERTIFICATION_SECTION_HEADING_PATTERN.test(sourceSegments[back])) return true;
      if (certificationNameTokens(sourceSegments[back]).length === 0) return false;
    }
    return false;
  });

  return sourceSegments.some((sourceSegment, index) => {
    if (!isCertificationClaim(sourceSegment) && !inCertificationSection[index]) return false;
    const sourceTokens = new Set(certificationNameTokens(sourceSegment));
    if (!claimTokens.every((token) => sourceTokens.has(token))) return false;
    if (
      claimsCertifiedStatus &&
      (!CERTIFIED_PATTERN.test(sourceSegment) || CERTIFICATION_PENDING_PATTERN.test(sourceSegment))
    ) {
      return false;
    }
    if (claimsOngoingStatus && !ONGOING_STATUS_PATTERN.test(sourceSegment)) return false;
    return true;
  });
}

/**
 * Collapse dotted legal-entity suffixes (`Empresa S.L.` -> `Empresa SL`).
 *
 * The employer/entity captures below stop at the first `.`, so `en Empresa S.L.`
 * used to capture only `Empresa S`, leaving the residue `S` as a claimed
 * employer token. `s` never appears in the source (which tokenizes to `s.l`), so
 * EVERY rewrite naming a Spanish company with a legal form was reported as an
 * unsupported employer claim. Folding first keeps the suffix inside the capture,
 * where EMPLOYER_SUFFIX_TOKENS drops it.
 */
function foldLegalEntitySuffixes(value: string): string {
  return value.replace(
    /\b(S\.L\.U|S\.L|S\.A\.U|S\.A|S\.A\.S|S\.Coop|S\.r\.l|S\.p\.A|B\.V|N\.V|S\.à\.r\.l|G\.m\.b\.H|L\.L\.C|L\.t\.d|I\.n\.c)\.?/giu,
    (match) => match.replace(/\./gu, ''),
  );
}

/** `2021-2024`, `03/2023` and friends are dates, never employer names. */
function isDateShapedToken(token: string): boolean {
  // Tested after normalizeEvidenceText, which turns every separator into a
  // space, so `2021-2024` arrives here as `2021 2024`.
  const compact = token.replace(/[\s/–—-]+/gu, ' ').trim();
  return /^\d{4}(?: \d{4})?$/u.test(compact) || /^\d{1,2} \d{2,4}$/u.test(compact) || /^\d{4} \d{1,2}$/u.test(compact);
}

function isProperEntityToken(value: string): boolean {
  const token = value.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.&'+#-]+$/gu, '');
  return /^\p{Lu}/u.test(token) || /^(?:[\p{Lu}\d]{2,}|\d+[\p{Lu}])(?:[.&'+#-].*)?$/u.test(token);
}

function appendProperEntityTokens(rawValue: string, entities: string[]): void {
  for (const rawToken of rawValue.trim().split(/\s+/u).slice(0, 5)) {
    if (!isProperEntityToken(rawToken)) break;
    const normalized = normalizeEvidenceText(rawToken);
    if (isDateShapedToken(normalized)) continue;
    // Normalization turns separators into spaces (`Coca-Cola` -> `coca cola`),
    // and the source token set is split the same way, so compare token by token
    // instead of the joined string, which could never be in the set.
    for (const token of normalizedTokens(normalized)) {
      if (token && !EMPLOYER_SUFFIX_TOKENS.has(token) && !MONTH_NAME_TOKENS.has(token)) entities.push(token);
    }
  }
}

function employmentEntityTokens(rawValue: string): string[] {
  const value = foldLegalEntitySuffixes(rawValue);
  const entities: string[] = [];
  for (const match of value.matchAll(/\b(?:at|for|en|para|chez|presso)\s+([^,.;:()\n]{2,80})/giu)) {
    appendProperEntityTokens(match[1], entities);
  }
  for (const match of value.matchAll(
    /\b(?:engineer|developer|manager|director(?:a)?|analyst|consultant|ingenier[oa]|desarrollador[ae]?|gerente|analista|consultor[ae]?)(?:\s+(?:de|of)?\s*\p{L}+){0,3}\s*(?:[,|@]|[–—-])\s*([^,.;:()\n]{2,80})/giu,
  )) {
    appendProperEntityTokens(match[1], entities);
  }
  for (const match of value.matchAll(/\b(?:company|empresa|employer)\s*[:=-]\s*([^,.;:()\n]{2,80})/giu)) {
    appendProperEntityTokens(match[1], entities);
  }
  return entities;
}

function sourceBacksOngoingStatus(claim: string, sourceSegments: string[]): boolean {
  const claimAnchors = new Set([
    ...employmentEntityTokens(claim),
    ...namedClaimTokens(claim).map((token) => normalizeEvidenceText(token)),
    ...technologyIds(claim),
    ...significantTokens(claim).filter(
      (token) =>
        !MONTH_NAME_TOKENS.has(token) &&
        !['actualidad', 'actualmente', 'current', 'currently', 'ongoing', 'present', 'presente', 'progress'].includes(
          token,
        ),
    ),
  ]);

  return sourceSegments.some((sourceSegment) => {
    if (!ONGOING_STATUS_PATTERN.test(sourceSegment)) return false;
    if (claimAnchors.size === 0) return true;
    const sourceAnchors = new Set([
      ...employmentEntityTokens(sourceSegment),
      ...namedClaimTokens(sourceSegment).map((token) => normalizeEvidenceText(token)),
      ...technologyIds(sourceSegment),
      ...significantTokens(sourceSegment),
    ]);
    return [...claimAnchors].some((token) =>
      [...sourceAnchors].some((sourceToken) => sourceToken === token || sharesPrefix(sourceToken, token, 5)),
    );
  });
}

function unsupported(category: UnsupportedSourceClaimCategory): UnsupportedSourceClaim {
  return { category };
}

interface SourceClaimEvidence {
  sourceSegments: string[];
  sourceDates: CvDateMention[];
  sourceNumericDateTokens: Set<string>;
  sourceNumbers: Set<string>;
  sourceTokens: Set<string>;
  sourceTechnologies: Set<string>;
  hasPositiveManagementClaim: boolean;
  hasNegativeManagementClaim: boolean;
}

function buildSourceClaimEvidence(sourceText: string): SourceClaimEvidence {
  return {
    sourceSegments: splitClaimSegments(sourceText),
    sourceDates: extractCvDateMentions(sourceText, DATE_COMPARISON_REFERENCE),
    sourceNumericDateTokens: new Set(
      [...sourceText.matchAll(/\b[0-3]?\d[/-][01]?\d[/-](?:19|20)\d{2}\b/gu)].map((match) => match[0]),
    ),
    sourceNumbers: new Set(numberTokens(sourceText)),
    // Folded on both sides, or a claim's `Empresa SL` could never match a source `Empresa S.L.`
    sourceTokens: new Set(normalizedTokens(foldLegalEntitySuffixes(sourceText))),
    sourceTechnologies: new Set(technologyIds(sourceText)),
    hasPositiveManagementClaim: POSITIVE_MANAGEMENT_PATTERN.test(sourceText),
    hasNegativeManagementClaim: NEGATIVE_MANAGEMENT_PATTERN.test(sourceText),
  };
}

function findUnsupportedSourceClaimWithEvidence(
  text: string,
  evidence: SourceClaimEvidence,
): UnsupportedSourceClaim | null {
  const {
    sourceSegments,
    sourceDates,
    sourceNumericDateTokens,
    sourceNumbers,
    sourceTokens,
    sourceTechnologies,
    hasPositiveManagementClaim,
    hasNegativeManagementClaim,
  } = evidence;

  for (const segment of splitClaimSegments(text)) {
    const claimDates = extractCvDateMentions(segment, DATE_COMPARISON_REFERENCE);
    if (claimDates.some((date) => !dateClaimIsSupported(date, sourceDates))) {
      return unsupported('date');
    }
    const unparsedNumericDate = [...segment.matchAll(/\b[0-3]?\d[/-][01]?\d[/-](?:19|20)\d{2}\b/gu)]
      .map((match) => match[0])
      .filter((token) => !claimDates.some((date) => date.raw === token))
      .some((token) => !sourceNumericDateTokens.has(token));
    if (unparsedNumericDate) {
      return unsupported('date');
    }
    if (ONGOING_STATUS_PATTERN.test(segment) && !sourceBacksOngoingStatus(segment, sourceSegments)) {
      return unsupported('date');
    }
    if (isCertificationClaim(segment) && !sourceBacksCertificationClaim(segment, sourceSegments)) {
      return unsupported('certification');
    }
    if (
      (POSITIVE_MANAGEMENT_PATTERN.test(segment) && !hasPositiveManagementClaim) ||
      (NEGATIVE_MANAGEMENT_PATTERN.test(segment) && !hasNegativeManagementClaim)
    ) {
      return unsupported('management');
    }

    const missingTechnology = technologyIds(segment).some((technology) => !sourceTechnologies.has(technology));
    if (missingTechnology) return unsupported('technology');

    const entityTokens = employmentEntityTokens(segment);
    if (entityTokens.some((token) => !sourceTokens.has(token))) return unsupported('employer');

    if (!isCertificationClaim(segment)) {
      const unsupportedNamedToken = namedClaimTokens(segment)
        .flatMap(namedClaimSubTokens)
        .filter((token) => !MONTH_NAME_TOKENS.has(token))
        .filter((token) => technologyIds(token).length === 0)
        .some((token) => !sourceTokens.has(token));
      if (unsupportedNamedToken) return unsupported('employer');
    }

    if (numberTokens(segment).some((number) => !sourceNumbers.has(number))) {
      return unsupported('metric');
    }
  }

  return null;
}

/**
 * Compiles source evidence once, then checks copy-ready claims without parsing
 * the full CV again. Generic prose is deliberately ignored: only dates/status,
 * numbers, named employers/products, certifications, and management claims are
 * checked.
 */
export function createSourceClaimChecker(sourceText: string): (text: string) => UnsupportedSourceClaim | null {
  const evidence = buildSourceClaimEvidence(sourceText);
  return (text) => findUnsupportedSourceClaimWithEvidence(text, evidence);
}
