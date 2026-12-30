import { DEFAULT_LOCALE, LOCALES, type Locale } from '../../../../i18n/locales';
import { ROAST_OUTPUT_LANGUAGE, ROAST_REFERENCE_DATE_LABEL } from '../../prompts/cv-roast-prompts';
import { PROMPT_TAGS } from '../../prompts/prompt-tags';
import { parseReferenceDateIso } from '../../utils/placeholder-patterns';
import { storedUserText, taggedBlock } from '../../utils/stored-message';
import type { AiJobParams } from '../job-params';

/**
 * What a CV Roast job was asked about, read back from its stored prompt: the
 * output gate runs with only the job row in hand (and the user MCP's sync call
 * has no row at all), so the prompt is the one record of what the model saw.
 * `buildCVRoastJobParams` writes these pieces with the same tags and markers.
 */
export interface CvRoastSource {
  /** The CV text as the model received it; null for a scanned CV, sent only as an image. */
  cv: string | null;
  /** The onboarding facts the person confirmed, also evidence for the rewrites. */
  confirmedFacts: string | null;
  /** The posting the CV is read against; '' without one. */
  jobDescription: string;
  /** The date the CV dates were classified against; null when the prompt had none. */
  referenceDate: Date | null;
  /** The language the analysis is written in. */
  locale: Locale;
}

function decodeLocale(systemPrompt: string): Locale {
  return LOCALES.find((locale) => systemPrompt.startsWith(ROAST_OUTPUT_LANGUAGE[locale])) ?? DEFAULT_LOCALE;
}

function decodeReferenceDate(systemPrompt: string): Date | null {
  const start = systemPrompt.indexOf(ROAST_REFERENCE_DATE_LABEL);
  if (start === -1) return null;
  const value = systemPrompt
    .slice(start + ROAST_REFERENCE_DATE_LABEL.length)
    .trimStart()
    .slice(0, 10);
  return parseReferenceDateIso(value);
}

export function decodeCvRoastPrompt(params: Pick<AiJobParams, 'systemPrompt' | 'userMessage'>): CvRoastSource {
  const userText = storedUserText(params.userMessage);
  return {
    cv: taggedBlock(userText, PROMPT_TAGS.cvContent),
    confirmedFacts: taggedBlock(userText, PROMPT_TAGS.confirmedFacts),
    jobDescription: taggedBlock(userText, PROMPT_TAGS.jobDescription) ?? '',
    referenceDate: decodeReferenceDate(params.systemPrompt),
    locale: decodeLocale(params.systemPrompt),
  };
}

/**
 * Everything the gate may treat as the person's own material: the CV plus the
 * facts they confirmed. Null for a scanned CV: grading against the prompt's own
 * instructions would count every fact read off the image as fabricated.
 */
export function cvRoastEvidence(source: Pick<CvRoastSource, 'cv' | 'confirmedFacts'>): string | null {
  if (source.cv === null) return null;
  return source.confirmedFacts ? `${source.cv}\n${source.confirmedFacts}` : source.cv;
}
