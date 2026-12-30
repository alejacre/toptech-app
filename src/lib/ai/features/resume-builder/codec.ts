import {
  RESUME_BUILDER_CV_HEADING,
  RESUME_BUILDER_LOCALES,
  type ResumeBuilderLocale,
} from '../../prompts/resume-builder-prompts';
import { PROMPT_TAGS } from '../../prompts/prompt-tags';
import { parseReferenceDateIso } from '../../utils/placeholder-patterns';
import { storedUserText, taggedBlock } from '../../utils/stored-message';

/**
 * What a Resume Builder job was asked to rewrite, read back from its stored
 * user prompt for the output gate and the persistence gate
 * (`convex/generatedResumes.ts`). `getResumeBuilderUserPrompt` writes each
 * piece as a JSON block under the same tag.
 */
export interface ResumeBuilderSource {
  originalCv: string;
  /** The person's answers as `question: answer` lines; '' without answers. */
  confirmedFacts: string;
  /** The placeholders the prompt authorized for unanswered gaps. */
  allowedPlaceholders: string[];
  jobDescription: string;
  referenceDate: Date | null;
  locale: ResumeBuilderLocale;
}

function jsonBlock(text: string, tag: string): unknown {
  const raw = taggedBlock(text, tag);
  return raw === null ? undefined : JSON.parse(raw);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function decodeResumeBuilderPrompt(userMessage: string): ResumeBuilderSource {
  const text = storedUserText(userMessage);
  const originalCv = jsonBlock(text, PROMPT_TAGS.originalCv);
  const answers = jsonBlock(text, PROMPT_TAGS.confirmedFacts);
  const placeholders = jsonBlock(text, PROMPT_TAGS.unansweredPlaceholders);
  const jobContext = jsonBlock(text, PROMPT_TAGS.targetJobContext);
  return {
    originalCv: typeof originalCv === 'string' ? originalCv : '',
    confirmedFacts: Array.isArray(answers)
      ? answers
          .filter(isRecord)
          .flatMap((answer) =>
            typeof answer.answer === 'string'
              ? [`${typeof answer.question === 'string' ? `${answer.question}: ` : ''}${answer.answer}`]
              : [],
          )
          .join('\n')
      : '',
    allowedPlaceholders: Array.isArray(placeholders)
      ? placeholders
          .filter(isRecord)
          .flatMap((entry) => (typeof entry.placeholder === 'string' && entry.placeholder ? [entry.placeholder] : []))
      : [],
    jobDescription:
      isRecord(jobContext) && typeof jobContext.jobDescription === 'string' ? jobContext.jobDescription : '',
    referenceDate: parseReferenceDateIso(taggedBlock(text, PROMPT_TAGS.referenceDate)),
    locale: RESUME_BUILDER_LOCALES.find((locale) => text.startsWith(RESUME_BUILDER_CV_HEADING[locale])) ?? 'es',
  };
}
