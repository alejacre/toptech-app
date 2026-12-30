import { AI_CONFIG } from '../../../constants/api';
import type { Locale } from '../../../../i18n/locales';
import {
  type CoverLetterTone,
  getCoverLetterSystemPrompt,
  getCoverLetterUserPrompt,
  resolveCoverLetterLocale,
} from '../../prompts/cover-letter-prompts';
import { COVER_LETTER_TOOL } from '../../prompts/cover-letter-tool';
import { AI_SAMPLING_TEMPERATURE, appendProfileContext, type AiJobParams } from '../job-params';

export function buildCoverLetterJobParams(
  input: {
    company: string;
    role: string;
    jobDescription: string;
    cvContent: string;
    tone: CoverLetterTone;
    locale: Locale;
  },
  profileContext?: string,
): AiJobParams {
  const systemPrompt = getCoverLetterSystemPrompt(
    input.locale,
    resolveCoverLetterLocale(input.jobDescription, input.locale),
  );

  return {
    systemPrompt: appendProfileContext(systemPrompt, profileContext),
    userMessage: JSON.stringify([
      {
        type: 'text',
        text: getCoverLetterUserPrompt(
          input.company,
          input.role,
          input.jobDescription,
          input.cvContent,
          input.tone,
          input.locale,
        ),
      },
    ]),
    toolDefinition: JSON.stringify(COVER_LETTER_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: COVER_LETTER_TOOL.name,
    maxTokens: AI_CONFIG.coverLetter.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}
