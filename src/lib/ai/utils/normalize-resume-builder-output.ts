import { isRecord } from '../../utils/type-guards';
export interface NormalizedResumeSection {
  sectionName: string;
  originalText: string;
  improvedText: string;
  tips: string[];
}

export interface NormalizedResumeBuilderOutput extends Record<string, unknown> {
  sections: NormalizedResumeSection[];
  atsKeywords: string[];
}

export class InvalidResumeBuilderOutputError extends Error {
  constructor(field: string) {
    super(`Invalid Resume Builder output: ${field}`);
    this.name = 'InvalidResumeBuilderOutputError';
  }
}

function parseArray(value: unknown, field: string): unknown[] {
  if (Array.isArray(value)) return value;

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value.replace(/;\s*$/, ''));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // The caller receives one stable structural error below.
    }
  }

  throw new InvalidResumeBuilderOutputError(field);
}

function requireString(value: unknown, field: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && value.trim().length === 0)) {
    throw new InvalidResumeBuilderOutputError(field);
  }
  return value;
}

function requireStringArray(value: unknown, field: string): string[] {
  const values = parseArray(value, field);
  if (values.length === 0) throw new InvalidResumeBuilderOutputError(field);
  return values.map((item, index) => requireString(item, `${field}[${index}]`));
}

const PROTECTED_PERSONAL_DETAIL_PATTERNS = [
  /\b(?:edad|age|âge|età)\s*[:=-]?\s*\d{1,3}(?:\s*(?:años?|years?\s+old|ans|anni))?\b/giu,
  /\b(?:fecha\s+de\s+nacimiento|date\s+of\s+birth|birth\s+date|dob|date\s+de\s+naissance|data\s+di\s+nascita)\s*[:=-]?\s*(?:(?:\d{1,4}[./-]){2}\d{1,4}|\d{1,2}\s+(?:de\s+)?[\p{L}.]{3,12}\s+(?:de\s+)?(?:19|20)\d{2})\b/giu,
  /\b(?:nacid[oa]|born|né(?:e)?|nat[oa])\s+(?:(?:el|on|le|il)\s+)?\d{1,2}\s+(?:de\s+)?[\p{L}.]{3,12}\s+(?:de\s+)?(?:19|20)\d{2}\b/giu,
];

export function removeProtectedPersonalDetails(value: string): string {
  return value
    .split('\n')
    .map((line) =>
      line
        .split('|')
        .map((segment) =>
          PROTECTED_PERSONAL_DETAIL_PATTERNS.reduce((sanitized, pattern) => sanitized.replace(pattern, ''), segment)
            .replace(/^[\s,;:/-]+|[\s,;:/-]+$/gu, '')
            .trim(),
        )
        .filter(Boolean)
        .join(' | '),
    )
    .join('\n')
    .replace(/^\n+|\n+$/gu, '')
    .replace(/\n{3,}/gu, '\n\n');
}

/**
 * Normalizes recoverable JSON-encoded arrays and rejects incomplete tool
 * output before it reaches persistence, rendering, copying, or PDF generation.
 */
export function normalizeResumeBuilderOutput(raw: unknown): NormalizedResumeBuilderOutput {
  if (!isRecord(raw)) throw new InvalidResumeBuilderOutputError('root');

  const rawSections = parseArray(raw.sections, 'sections');
  if (rawSections.length === 0) throw new InvalidResumeBuilderOutputError('sections');

  const sections = rawSections.map((value, index) => {
    if (!isRecord(value)) throw new InvalidResumeBuilderOutputError(`sections[${index}]`);

    return {
      sectionName: requireString(value.sectionName, `sections[${index}].sectionName`),
      originalText: removeProtectedPersonalDetails(
        requireString(value.originalText, `sections[${index}].originalText`, true),
      ),
      improvedText: removeProtectedPersonalDetails(
        requireString(value.improvedText, `sections[${index}].improvedText`),
      ),
      tips: requireStringArray(value.tips, `sections[${index}].tips`),
    };
  });

  return {
    sections,
    atsKeywords: requireStringArray(raw.atsKeywords, 'atsKeywords'),
  };
}
