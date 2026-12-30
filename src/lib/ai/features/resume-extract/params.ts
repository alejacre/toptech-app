import { AI_CONFIG } from '../../../constants/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import {
  getResumeExtractImageUserPrompt,
  getResumeExtractSystemPrompt,
  getResumeExtractUserPrompt,
} from '../../prompts/resume-extract-prompts';
import { RESUME_EXTRACT_TOOL } from '../../prompts/resume-extract-tool';
import { AI_SAMPLING_TEMPERATURE, type AiJobParams } from '../job-params';

/**
 * Structured extraction of a CV into a "Mi CV" document. One assist of quota.
 * Pass `imageStorageIds` instead of text for a scanned CV: `processJob`
 * prepends the stored page image and the prompt asks to read it.
 */
export function buildResumeExtractJobParams(
  cvText: string,
  locale: string = 'es',
  imageStorageIds?: Id<'_storage'>[],
): AiJobParams {
  const fromImage = Boolean(imageStorageIds?.length);
  return {
    systemPrompt: getResumeExtractSystemPrompt(locale),
    userMessage: JSON.stringify([
      {
        type: 'text',
        text: fromImage ? getResumeExtractImageUserPrompt(locale) : getResumeExtractUserPrompt(cvText, locale),
      },
    ]),
    toolDefinition: JSON.stringify(RESUME_EXTRACT_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: RESUME_EXTRACT_TOOL.name,
    maxTokens: AI_CONFIG.resumeExtract.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
    resumeContext: { target: 'document', kind: 'extract' },
    ...(fromImage && { imageStorageIds }),
  };
}
