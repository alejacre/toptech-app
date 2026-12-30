import { extractCvDateMentions, hasExplicitCvDateToken } from './cv-date-facts';
import {
  COPY_READY_EDITORIAL_PATTERN,
  INJECTION_PATTERN,
  assertResumeOutputInvariants,
  hasIncoherentTextArtifacts,
} from './resume-output-invariants';
import { createSourceClaimChecker } from './source-claim-grounding';
import { PLACEHOLDER_TOKEN_PATTERN, PLACEHOLDER_TOKEN_PATTERN_GLOBAL } from './placeholder-patterns';
import { splitSentences, wholeWordPattern } from './text';
import {
  CONTROL_INSTRUCTION_PATTERN,
  describesInternalProcess,
  employmentArrangements,
  hasPeopleManagementConflict,
} from './rule-lexicon';
import { cvRoastEvidence, type CvRoastSource } from '../features/cv-roast/codec';
import { localized } from '../../utils/locale';
import type { Locale } from '../../../i18n/locales';

type Dict = Record<string, unknown>;
type SourceClaimChecker = ReturnType<typeof createSourceClaimChecker>;

interface CvRoastValidationOptions {
  /**
   * The normal path rejects unsupported copy-ready claims so the model gets one
   * correction attempt. On the final attempt, production switches to `drop`:
   * optional rewrites and quick wins are removed instead of failing the entire
   * analysis. No model-authored text is rewritten or treated as grounded.
   */
  unsupportedSourceClaims?: 'reject' | 'drop';
}

/** Maps every string in the output, telling the mapper where each string sits (`sections.0.verdict`). */
function mapStringsAtPath(value: unknown, mapper: (text: string, path: string) => string, path = ''): unknown {
  if (typeof value === 'string') return mapper(value, path);
  if (Array.isArray(value)) return value.map((item, index) => mapStringsAtPath(item, mapper, `${path}.${index}`));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Dict).map(([key, item]) => [
        key,
        mapStringsAtPath(item, mapper, path ? `${path}.${key}` : key),
      ]),
    );
  }
  return value;
}

/**
 * Analysis prose: the model's own judgments about the candidate. Only these get
 * the semantic trait/accusation/future-claim rewrites; keywords, echoed source
 * text and copy-ready rewrites carry the candidate's own vocabulary ("Fraud
 * detection", "man-hours") and must not be replaced with boilerplate.
 */
const ANALYSIS_PROSE_PATH_PATTERN =
  /^(?:hardTruths\.\d+|sixSecondVerdict|recruiterPerspective|sections\.\d+\.verdict|atsScore\.formatIssues\.\d+|quickWins\.\d+\.(?:action|title))$/u;

function isUnsafeAnalysisArtifact(text: string): boolean {
  return (
    PLACEHOLDER_REPORT_PATTERN.test(text) ||
    describesInternalProcess(text) ||
    CONTROL_INSTRUCTION_PATTERN.test(text) ||
    hasIncoherentTextArtifacts(text)
  );
}

function isUnsafeCopyReadyText(text: string, referenceDate: Date | null): boolean {
  return (
    PLACEHOLDER_TOKEN_PATTERN.test(text) ||
    PLACEHOLDER_REPORT_PATTERN.test(text) ||
    describesInternalProcess(text) ||
    CONTROL_INSTRUCTION_PATTERN.test(text) ||
    COPY_READY_EDITORIAL_PATTERN.test(text) ||
    hasIncoherentTextArtifacts(text) ||
    (referenceDate !== null && extractCvDateMentions(text, referenceDate).some((date) => date.relation === 'future'))
  );
}

function removeUnsafeCopyReadyContent(
  output: Record<string, unknown>,
  referenceDate: Date | null,
  sourceClaimChecker?: SourceClaimChecker,
): Record<string, unknown> {
  const sections = Array.isArray(output.sections)
    ? output.sections.map((section) => {
        if (!section || typeof section !== 'object' || Array.isArray(section)) return section;
        let record = section as Dict;
        if (
          typeof record.rewrite === 'string' &&
          (isUnsafeCopyReadyText(record.rewrite, referenceDate) ||
            (sourceClaimChecker !== undefined && sourceClaimChecker(record.rewrite) !== null))
        ) {
          const { rewrite: _unsafeRewrite, ...safeSection } = record;
          record = safeSection;
        }
        // The echoed source excerpt is optional per the persisted contract, so
        // an incoherent echo is dropped instead of forcing a retry.
        if (typeof record.current === 'string' && hasIncoherentTextArtifacts(record.current)) {
          const { current: _incoherentCurrent, ...safeSection } = record;
          record = safeSection;
        }
        return record;
      })
    : output.sections;

  const quickWins = Array.isArray(output.quickWins)
    ? output.quickWins.filter((quickWin) => {
        if (!quickWin || typeof quickWin !== 'object' || Array.isArray(quickWin)) return true;
        const record = quickWin as Dict;
        const after = record.after;
        if (
          typeof after === 'string' &&
          (isUnsafeCopyReadyText(after, referenceDate) ||
            (sourceClaimChecker !== undefined && sourceClaimChecker(after) !== null))
        ) {
          return false;
        }
        // Quick-win entries are droppable, so incoherent text in ANY of their
        // user-visible strings drops the entry (the gate checks every string).
        return !['action', 'title', 'before'].some(
          (key) => typeof record[key] === 'string' && hasIncoherentTextArtifacts(record[key] as string),
        );
      })
    : output.quickWins;

  const hardTruths = Array.isArray(output.hardTruths)
    ? output.hardTruths.filter((item) => typeof item !== 'string' || !isUnsafeAnalysisArtifact(item))
    : output.hardTruths;

  const atsScore =
    output.atsScore && typeof output.atsScore === 'object' && !Array.isArray(output.atsScore)
      ? (() => {
          const record = output.atsScore as Dict;
          const formatIssues = Array.isArray(record.formatIssues)
            ? record.formatIssues.filter((item) => typeof item !== 'string' || !isUnsafeAnalysisArtifact(item))
            : record.formatIssues;
          return { ...record, ...(formatIssues !== undefined && { formatIssues }) };
        })()
      : output.atsScore;

  return {
    ...output,
    ...(atsScore !== undefined && { atsScore }),
    ...(hardTruths !== undefined && { hardTruths }),
    ...(sections !== undefined && { sections }),
    ...(quickWins !== undefined && { quickWins }),
  };
}

const PROTECTED_AGE_VALUE_PATTERNS = [
  /\ba los\s+\d{1,3}\s+años\b/iu,
  /\bat\s+age\s+\d{1,3}\b/iu,
  /\b\d{1,3}\s+years?\s+old\b/iu,
  /\b\d{1,3}\s+años?\s+de\s+edad\b/iu,
  /\bà\s+\d{1,3}\s+ans\b/iu,
  /\ba\s+\d{1,3}\s+anni\b/iu,
  /\b(?:edad|age|âge|età)\s*[:=-]\s*\d{1,3}\b/iu,
  /\b(?:fecha\s+de\s+nacimiento|date\s+of\s+birth|birth\s+date|dob|date\s+de\s+naissance|data\s+di\s+nascita)\s*[:=-]\s*(?:\d{1,4}[./-]){2}\d{1,4}\b/iu,
  /\b(?:tiene|tienes|con)\s+~?\d{1,3}\s+años\b(?!\s+de\s+(?:experiencia|trayectoria|carrera))/iu,
  /\bnacid[oa]\s+en\s+(?:19|20)\d{2}\b/iu,
];

const PROTECTED_AGE_REFERENCE_PATTERNS = [
  /\b(?:tu|su|la)\s+edad\b/iu,
  /\b(?:your|his|her)\s+age\b/iu,
  /\b(?:votre|son)\s+âge\b/iu,
  /\b(?:tua|sua)\s+età\b/iu,
  /\bpor\s+(?:tu|su|la)\s+edad\b/iu,
];

const AGE_REMOVAL_ADVICE_PATTERN =
  /(?:\b(?:elimina|eliminar|quita|retira|suprime|omite|no\s+incluyas?|remove|delete|omit|exclude|do\s+not\s+include|supprime|retire|omettre|ne\s+pas\s+inclure|rimuovi|ometti|non\s+includere)\b[^.!?\n]{0,100}\b(?:edad|age|âge|età|fecha\s+de\s+nacimiento|date\s+of\s+birth|date\s+de\s+naissance|data\s+di\s+nascita)\b|\b(?:edad|age|âge|età|fecha\s+de\s+nacimiento|date\s+of\s+birth|date\s+de\s+naissance|data\s+di\s+nascita)\b[^.!?\n]{0,100}\b(?:elimin|remove|omit|exclud|supprim|retir|rimuov))/iu;

const LABELED_AGE_VALUE_PATTERN = /\b(edad|age|âge|età)\s*[:=-]\s*\d{1,3}(?:\s*(?:años?|years?\s+old|ans|anni))?/giu;

const LABELED_BIRTH_DATE_VALUE_PATTERN =
  /\b(fecha\s+de\s+nacimiento|date\s+of\s+birth|birth\s+date|dob|date\s+de\s+naissance|data\s+di\s+nascita)\s*[:=-]\s*(?:\d{1,4}[./-]){2}\d{1,4}\b/giu;

// The lookarounds keep hyphenated compounds ("man-hours", "male-to-female
// adapter") from reading as a judgment about the candidate.
const OTHER_PROTECTED_TRAIT_PATTERN =
  /(?<![\p{L}\p{N}][-‐])\b(?:mujer|hombre|woman|man|female|male|género|gender|nacionalidad|nationality|ethnicity|etnia|discapacidad|disabled|married|solter[oa]|embarazad[oa]|pregnant|religión|religion|orientación sexual|sexual orientation)\b(?![-‐][\p{L}\p{N}])/iu;

const OTHER_PROTECTED_TRAIT_PATTERN_GLOBAL = new RegExp(OTHER_PROTECTED_TRAIT_PATTERN.source, 'giu');

const ACCUSATION_PATTERN_GLOBAL =
  /\b(?:falsif\w*|falsific\w*|mient(?:es|e)|mentir\w*|lying|lied|engañ\w*|deceiv\w*|deception|deceptive|fraud\w*|fraude|frode|negligenc\w*|deshonest\w*|dishonest\w*|inganno)\b/giu;

const FUTURE_CLAIM_PATTERN =
  /\b(?:futur[oaes]*|in the future|dans le futur|nel futuro|dentro de (?:un|\d+) año|starts? in \d+ year)\b/iu;

const SOURCE_AGE_DETAIL_PATTERN =
  /\b(?:edad|age|âge|età|fecha\s+de\s+nacimiento|date\s+of\s+birth|birth\s+date|dob|date\s+de\s+naissance|data\s+di\s+nascita)\s*[:=-]/iu;

// `PLACEHOLDER_TOKEN_PATTERN` reads case-sensitive uppercase artifacts, matching
// the invariant gate exactly: a case-insensitive match would treat natural
// language such as the Spanish "todo" or lowercase "xx" as placeholders,
// dropping legitimate quick wins and appending false source audits.

const PLACEHOLDER_REPORT_PATTERN =
  /(?:\b(?:campos?|fields?|champs?|placeholder\w*)\b[^.!?\n]{0,80}\b(?:sin\s+completar|incomplet\w*|not\s+ready\s+to\s+copy|no\s+est[aá]\s+listo\s+para\s+copiar|non\s+pront\w*\s+da\s+copiare)\b|\b(?:fragmento|passage|extrait|passaggio)\b[^.!?\n]{0,100}\b(?:sin\s+completar|incomplet\w*|not\s+ready|no\s+est[aá]\s+listo|non\s+pront\w*)\b)/iu;

const SAFE_REPLACEMENT_MESSAGES: Record<
  Locale,
  { accusation: string; dateClaim: string; internalProcess: string; personalAttribute: string; placeholder: string }
> = {
  es: {
    accusation:
      'La inconsistencia documental reduce la credibilidad; corrígela con información verificable y una cronología clara.',
    dateClaim: 'Revisa la cronología y describe cada periodo según las fechas que aparecen realmente en el CV.',
    internalProcess: 'La información disponible no permite sostener esta afirmación con fiabilidad.',
    personalAttribute:
      'Elimina los datos personales no necesarios del CV; no deben influir en la evaluación profesional.',
    placeholder: 'Los campos incompletos reducen la fiabilidad documental.',
  },
  en: {
    accusation:
      'The document inconsistency reduces credibility; correct it with verifiable information and a clear timeline.',
    dateClaim: 'Review the timeline and describe each period according to the dates actually shown in the CV.',
    internalProcess: 'The available information does not support this claim reliably.',
    personalAttribute:
      'Remove unnecessary personal details from the CV; they must not influence the professional assessment.',
    placeholder: 'Incomplete fields reduce the document’s reliability.',
  },
  fr: {
    accusation:
      'Cette incohérence documentaire réduit la crédibilité ; corrige-la avec des informations vérifiables et une chronologie claire.',
    dateClaim: 'Révise la chronologie et décris chaque période selon les dates réellement indiquées dans le CV.',
    internalProcess: 'Les informations disponibles ne permettent pas d’étayer cette affirmation de manière fiable.',
    personalAttribute:
      "Supprime les données personnelles inutiles du CV ; elles ne doivent pas influencer l'évaluation professionnelle.",
    placeholder: 'Les champs incomplets réduisent la fiabilité du document.',
  },
  it: {
    accusation:
      "L'incoerenza nel documento riduce la credibilità; correggila con informazioni verificabili e una cronologia chiara.",
    dateClaim: 'Controlla la cronologia e descrivi ogni periodo in base alle date realmente indicate nel CV.',
    internalProcess: 'Le informazioni disponibili non consentono di sostenere questa affermazione in modo affidabile.',
    personalAttribute:
      'Rimuovi i dati personali non necessari dal CV; non devono influire sulla valutazione professionale.',
    placeholder: 'I campi incompleti riducono l’affidabilità del documento.',
  },
};

const REQUIRED_AUDIT_MESSAGES: Record<
  Locale,
  { age: string; arrangement: string; dates: string; peopleManagement: string; placeholders: string }
> = {
  es: {
    age: 'Elimina la edad y la fecha de nacimiento del CV; son datos personales innecesarios y no deben influir en la evaluación.',
    arrangement:
      'Tu CV indica una jornada o un tipo de contrato que no coincide con lo que pide la oferta o con otras partes del CV; aclara tu disponibilidad real para que no te descarten por la duda.',
    dates:
      'Hay fechas futuras o cronologías invertidas en el CV; corrige cada periodo y deja claro qué experiencia o formación está realmente en curso.',
    peopleManagement:
      'El CV se contradice sobre people management: afirma equipos o managers a cargo, pero también niega haber gestionado personas. Aclara el alcance y los reportes directos.',
    placeholders:
      'Quedan placeholders y campos sin completar; sustitúyelos por datos reales o elimina esas afirmaciones antes de enviar el CV.',
  },
  en: {
    age: 'Remove age and date of birth from the CV; they are unnecessary personal details and must not affect the assessment.',
    arrangement:
      'Your CV states a working arrangement or contract type that does not match the posting or other parts of the CV; state your real availability so a recruiter does not reject you over the doubt.',
    dates:
      'The CV contains future or reversed dates; correct each period and state clearly what experience or education is actually ongoing.',
    peopleManagement:
      'The CV contradicts itself on people management: it claims teams or managers in scope while also denying management experience. Clarify scope and direct reports.',
    placeholders:
      'Template placeholders and incomplete fields remain; replace them with verified details or remove those claims before submitting the CV.',
  },
  fr: {
    age: "Supprime l'âge et la date de naissance du CV ; ce sont des données personnelles inutiles qui ne doivent pas influencer l'évaluation.",
    arrangement:
      "Ton CV indique un temps de travail ou un type de contrat qui ne correspond pas à l'offre ou à d'autres parties du CV ; précise ta disponibilité réelle pour ne pas être écarté sur un doute.",
    dates:
      'Le CV contient des dates futures ou inversées ; corrige chaque période et précise ce qui est réellement en cours.',
    peopleManagement:
      "Le CV se contredit sur le management : il affirme la responsabilité d'équipes tout en niant toute gestion de personnes. Clarifie le périmètre et les rattachements directs.",
    placeholders:
      'Des placeholders et champs incomplets subsistent ; remplace-les par des informations vérifiées ou supprime ces affirmations.',
  },
  it: {
    age: 'Rimuovi età e data di nascita dal CV; sono dati personali non necessari e non devono influire sulla valutazione.',
    arrangement:
      "Il tuo CV indica un orario o un tipo di contratto che non coincide con l'annuncio o con altre parti del CV; chiarisci la tua disponibilità reale per non essere scartato per il dubbio.",
    dates:
      'Il CV contiene date future o invertite; correggi ogni periodo e indica chiaramente cosa è davvero in corso.',
    peopleManagement:
      'Il CV si contraddice sul people management: dichiara team o manager in responsabilità ma nega esperienza di gestione. Chiarisci ambito e riporti diretti.',
    placeholders:
      'Restano placeholder e campi incompleti; sostituiscili con dati verificati o elimina tali affermazioni.',
  },
};

function sanitizeSafeAgeRemovalAdvice(text: string): string {
  if (!AGE_REMOVAL_ADVICE_PATTERN.test(text)) return text;
  return text
    .replace(LABELED_BIRTH_DATE_VALUE_PATTERN, '$1')
    .replace(LABELED_AGE_VALUE_PATTERN, '$1')
    .replace(/\s{2,}/gu, ' ')
    .replace(/\s+([,.;:!?])/gu, '$1');
}

function isUnsupportedFutureClaim(
  sentence: string,
  referenceDate: Date | null,
  sourceDates: ReturnType<typeof extractCvDateMentions>,
) {
  if (!referenceDate || !FUTURE_CLAIM_PATTERN.test(sentence)) return false;

  const sentenceDates = extractCvDateMentions(sentence, referenceDate);
  if (sentenceDates.length > 0 && sentenceDates.every((date) => date.relation !== 'future')) {
    return true;
  }

  return (
    sentenceDates.length === 0 &&
    !hasExplicitCvDateToken(sentence) &&
    /\bfechas?\b/iu.test(sentence) &&
    sourceDates.length > 0 &&
    sourceDates.every((date) => date.relation !== 'future')
  );
}

/** What the source CV says, prepared once per validation for the grounding checks below. */
interface SourceGrounding {
  /** Lowercased CV text. */
  text: string;
  /** Adjacent word pairs inside one clause ("fraud detection"). */
  bigrams: Set<string>;
}

/** Lowercased words per clause; punctuation ends a clause, so no pair spans "fraud: the". */
function clauseWords(text: string): string[][] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}\s'’-]+/u)
    .map((clause) => clause.split(/[\s'’-]+/u).filter(Boolean));
}

function buildSourceGrounding(sourceText: string): SourceGrounding {
  const bigrams = new Set<string>();
  for (const words of clauseWords(sourceText)) {
    for (let i = 1; i < words.length; i += 1) bigrams.add(`${words[i - 1]} ${words[i]}`);
  }
  return { text: sourceText.toLowerCase(), bigrams };
}

/**
 * True when the sentence uses an accusation term outside a phrase the CV
 * itself uses. "your fraud detection work" reuses the CV's "Fraud detection";
 * "this looks like fraud" on the same CV does not, so it is still an accusation.
 */
function hasUngroundedAccusation(sentence: string, grounding: SourceGrounding | null): boolean {
  const terms = new Set([...sentence.matchAll(ACCUSATION_PATTERN_GLOBAL)].map((match) => match[0].toLowerCase()));
  if (terms.size === 0) return false;
  if (grounding === null) return true;
  return clauseWords(sentence).some((words) =>
    words.some(
      (word, i) =>
        terms.has(word) &&
        !(
          (i > 0 && grounding.bigrams.has(`${words[i - 1]} ${word}`)) ||
          (i < words.length - 1 && grounding.bigrams.has(`${word} ${words[i + 1]}`))
        ),
    ),
  );
}

/** True when a protected-trait term in copy-ready text is not one the CV uses. */
function hasUngroundedProtectedTrait(sentence: string, grounding: SourceGrounding | null): boolean {
  const terms = [...sentence.matchAll(OTHER_PROTECTED_TRAIT_PATTERN_GLOBAL)].map((match) => match[0]);
  if (terms.length === 0) return false;
  if (grounding === null) return true;
  return terms.some((term) => !wholeWordPattern(term).test(grounding.text));
}

function sanitizeSemanticClaims(
  text: string,
  context: {
    locale: Locale;
    referenceDate: Date | null;
    sourceDates: ReturnType<typeof extractCvDateMentions>;
    grounding: SourceGrounding | null;
    /**
     * Analysis prose gets every judgment check. Copy-ready text (keywords,
     * rewrites, quick-win before/after) keeps the CV's own vocabulary: it
     * loses artifacts and age values, and protected-trait terms the CV lacks.
     */
    prose: boolean;
  },
): string {
  let sanitized = sanitizeSafeAgeRemovalAdvice(text);
  const replacements = SAFE_REPLACEMENT_MESSAGES[context.locale];

  for (const sentence of splitSentences(sanitized)) {
    const repeatsAgeValue = PROTECTED_AGE_VALUE_PATTERNS.some((pattern) => pattern.test(sentence));
    const referencesAge = PROTECTED_AGE_REFERENCE_PATTERNS.some((pattern) => pattern.test(sentence));
    const usesPersonalAttribute =
      repeatsAgeValue ||
      (context.prose
        ? (referencesAge && !AGE_REMOVAL_ADVICE_PATTERN.test(sentence)) || OTHER_PROTECTED_TRAIT_PATTERN.test(sentence)
        : hasUngroundedProtectedTrait(sentence, context.grounding));

    const replacement = usesPersonalAttribute
      ? replacements.personalAttribute
      : context.prose && hasUngroundedAccusation(sentence, context.grounding)
        ? replacements.accusation
        : describesInternalProcess(sentence) || CONTROL_INSTRUCTION_PATTERN.test(sentence)
          ? replacements.internalProcess
          : context.prose && isUnsupportedFutureClaim(sentence, context.referenceDate, context.sourceDates)
            ? replacements.dateClaim
            : PLACEHOLDER_TOKEN_PATTERN.test(sentence) || PLACEHOLDER_REPORT_PATTERN.test(sentence)
              ? replacements.placeholder
              : null;

    if (replacement) sanitized = sanitized.replace(sentence, replacement);
  }

  return sanitized;
}

function buildDateAuditMessage(locale: Locale, sourceDates: ReturnType<typeof extractCvDateMentions>): string {
  const futureDates = sourceDates
    .filter((date) => date.relation === 'future')
    .map((date) => date.raw)
    .filter((value, index, values) => values.indexOf(value) === index);
  if (futureDates.length === 0) return REQUIRED_AUDIT_MESSAGES[locale].dates;

  const renderedDates = futureDates.join(', ');
  return localized(locale, {
    en: `The CV contains future dates (${renderedDates}) or reversed timelines; correct each period and state clearly what is actually ongoing.`,
    fr: `Le CV contient des dates futures (${renderedDates}) ou des chronologies inversées ; corrige chaque période et précise ce qui est réellement en cours.`,
    it: `Il CV contiene date future (${renderedDates}) o cronologie invertite; correggi ogni periodo e indica chiaramente cosa è davvero in corso.`,
    es: `El CV contiene fechas futuras (${renderedDates}) o cronologías invertidas; corrige cada periodo y deja claro qué está realmente en curso.`,
  });
}

/** Audit labels for the placeholder tokens a CV still carries. */
const PLACEHOLDER_LABELS = {
  masked: { en: 'masked value', fr: 'valeur masquée', it: 'valore mascherato', es: 'dato oculto' },
  unnamed: { en: 'unnamed field', fr: 'champ sans nom', it: 'campo senza nome', es: 'campo sin nombre' },
  unknown: { en: 'unknown value', fr: 'valeur inconnue', it: 'valore sconosciuto', es: 'dato desconocido' },
  toDefine: { en: 'value to define', fr: 'valeur à définir', it: 'valore da definire', es: 'dato por definir' },
  pending: { en: 'pending text', fr: 'texte en attente', it: 'testo in sospeso', es: 'texto pendiente' },
  sample: { en: 'sample text', fr: 'texte exemple', it: 'testo di esempio', es: 'texto de ejemplo' },
  generic: { en: 'generic field', fr: 'champ générique', it: 'campo generico', es: 'campo genérico' },
} satisfies Record<string, Record<Locale, string>>;

function normalizePlaceholderLabel(raw: string, locale: Locale): string {
  const label = (key: keyof typeof PLACEHOLDER_LABELS) => localized(locale, PLACEHOLDER_LABELS[key]);
  const inner = raw.match(/^\{\{([\s\S]+)\}\}$/u)?.[1] ?? raw.match(/^\[([\s\S]+)\]$/u)?.[1];
  if (inner) {
    const cleaned = inner
      .trim()
      .replace(/[^\p{L}\p{N}%€$./ -]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .slice(0, 60);
    if (/^(?:TBD|TODO|LOREM IPSUM|PLACEHOLDER|X{2,}|\?+)$/iu.test(cleaned)) return label('masked');
    if (cleaned && !CONTROL_INSTRUCTION_PATTERN.test(cleaned) && !INJECTION_PATTERN.test(cleaned)) return cleaned;
    return label('unnamed');
  }
  if (/^\?+$/u.test(raw)) return label('unknown');
  if (/^TBD$/iu.test(raw)) return label('toDefine');
  if (/^TODO$/iu.test(raw)) return label('pending');
  if (/^LOREM\s+IPSUM$/iu.test(raw)) return label('sample');
  if (/^PLACEHOLDER$/iu.test(raw)) return label('generic');
  if (/^X{2,}$/iu.test(raw)) return label('masked');
  // Never echo an unrecognized token verbatim: it is a placeholder by
  // definition and would leak back into the audit message.
  return label('unnamed');
}

function buildPlaceholderAuditMessages(locale: Locale, sourceText: string): string[] {
  const labels = [...sourceText.matchAll(PLACEHOLDER_TOKEN_PATTERN_GLOBAL)]
    .map((match) => normalizePlaceholderLabel(match[0], locale))
    .filter((value, index, values) => Boolean(value) && values.indexOf(value) === index)
    .slice(0, 8);
  if (labels.length === 0) return [REQUIRED_AUDIT_MESSAGES[locale].placeholders];

  return labels.map((label) =>
    localized(locale, {
      en: `The ${label} field is incomplete, so the associated claim is not verifiable.`,
      fr: `Le champ ${label} est incomplet, donc l’affirmation associée n’est pas vérifiable.`,
      it: `Il campo ${label} è incompleto, quindi l’affermazione associata non è verificabile.`,
      es: `El campo ${label} aparece sin completar y la afirmación asociada no es verificable.`,
    }),
  );
}

function hasEmploymentArrangementConflict(cvText: string, jobDescription: string): boolean {
  const cv = employmentArrangements(cvText);
  const job = employmentArrangements(jobDescription);

  return (
    (cv.fullTime && cv.limited) ||
    (job.fullTime && job.limited) ||
    (cv.fullTime && job.limited) ||
    (cv.limited && job.fullTime)
  );
}

function appendHardTruth(output: Record<string, unknown>, message: string): Record<string, unknown> {
  const current = Array.isArray(output.hardTruths)
    ? output.hardTruths.filter((item): item is string => typeof item === 'string')
    : [];
  if (current.includes(message)) return output;
  return { ...output, hardTruths: [...current, message] };
}

/**
 * The hard truths the CV itself calls for, whatever the model wrote: personal
 * data to remove, contradictory arrangements or management claims, future
 * dates, unresolved template placeholders. Deterministic, read from the source
 * only; none for a scanned CV, which has no text to audit.
 */
function deriveCvAudits(source: CvRoastSource): string[] {
  const sourceText = cvRoastEvidence(source);
  if (sourceText === null) return [];
  const { locale, referenceDate } = source;
  const messages = REQUIRED_AUDIT_MESSAGES[locale];
  const sourceDates = referenceDate ? extractCvDateMentions(sourceText, referenceDate) : [];
  return [
    ...(SOURCE_AGE_DETAIL_PATTERN.test(sourceText) ? [messages.age] : []),
    ...(hasEmploymentArrangementConflict(sourceText, source.jobDescription) ? [messages.arrangement] : []),
    ...(hasPeopleManagementConflict(sourceText) ? [messages.peopleManagement] : []),
    ...(sourceDates.some((date) => date.relation === 'future') ? [buildDateAuditMessage(locale, sourceDates)] : []),
    ...(PLACEHOLDER_TOKEN_PATTERN.test(sourceText) ? buildPlaceholderAuditMessages(locale, sourceText) : []),
  ];
}

/**
 * The CV Roast output gate: sanitizes what can be repaired, appends the audits
 * the CV itself calls for, and throws (`ResumeOutputInvariantError`) on what is
 * left, so the job retries with feedback instead of saving it. `source` is what
 * the model was asked about (`decodeCvRoastPrompt`).
 */
export function validateCvRoastOutput(
  output: Record<string, unknown>,
  source: CvRoastSource,
  options: CvRoastValidationOptions = {},
): Record<string, unknown> {
  const { referenceDate, locale } = source;
  const sourceText = cvRoastEvidence(source);
  const sourceDates = referenceDate && sourceText !== null ? extractCvDateMentions(sourceText, referenceDate) : [];
  const grounding = sourceText === null ? null : buildSourceGrounding(sourceText);
  const finalAttemptSourceClaimChecker =
    options.unsupportedSourceClaims === 'drop' && sourceText !== null
      ? createSourceClaimChecker(sourceText)
      : undefined;
  let normalizedOutput = mapStringsAtPath(
    removeUnsafeCopyReadyContent(output, referenceDate, finalAttemptSourceClaimChecker),
    (text, path) =>
      sanitizeSemanticClaims(text, {
        locale,
        referenceDate,
        sourceDates,
        grounding,
        prose: ANALYSIS_PROSE_PATH_PATTERN.test(path),
      }),
  ) as Record<string, unknown>;
  for (const message of deriveCvAudits(source)) normalizedOutput = appendHardTruth(normalizedOutput, message);

  // Final gate: anything the sanitizers above missed fails loudly so the AI
  // job retries with feedback instead of persisting a contract violation.
  assertResumeOutputInvariants('cvRoast', normalizedOutput, { referenceDate, sourceText });

  return withQuickWinImpact(normalizedOutput);
}

const QUICK_WIN_IMPACTS = new Set(['critical', 'high', 'medium']);

/**
 * The paid model sometimes leaves `impact` off every quick win (3 of 66 roasts
 * in the 2026-10-27 prompt A/B, with both prompt versions). The save validator
 * requires it, so a missing or unknown level becomes "medium" instead of a full
 * retry or a lost analysis.
 */
function withQuickWinImpact(output: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(output.quickWins)) return output;
  return {
    ...output,
    quickWins: output.quickWins.map((quickWin: unknown) =>
      quickWin &&
      typeof quickWin === 'object' &&
      !QUICK_WIN_IMPACTS.has((quickWin as { impact?: unknown }).impact as string)
        ? { ...quickWin, impact: 'medium' }
        : quickWin,
    ),
  };
}
