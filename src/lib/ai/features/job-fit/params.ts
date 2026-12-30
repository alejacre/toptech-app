import { AI_CONFIG } from '../../../constants/api';
import type { Locale } from '../../../../i18n/locales';
import { JOB_FIT_TOOL } from '../../prompts/job-fit-tool';
import {
  getJobFitSystemPrompt,
  getJobFitUserPrompt,
  type JobFitPostingFacts,
  type JobFitUserPreferences,
} from '../../prompts/job-fit-prompts';
import { AI_SAMPLING_TEMPERATURE, appendProfileContext, type AiJobParams, type MessageContent } from '../job-params';

export function buildJobFitJobParams(options: {
  jobDescription: string;
  company: string;
  role: string;
  locale: Locale;
  profileContext?: string;
  /** CV text. Without it the prompt refuses to score skills and experience. */
  candidateCv?: string;
  postingFacts?: JobFitPostingFacts;
  preferences?: JobFitUserPreferences;
}): AiJobParams {
  const { jobDescription, company, role, locale, profileContext, candidateCv, postingFacts, preferences } = options;

  const systemPrompt = appendProfileContext(getJobFitSystemPrompt(locale), profileContext);

  const userPrompt = getJobFitUserPrompt({
    jobDescription,
    company,
    role,
    locale,
    candidateCv,
    postingFacts,
    preferences,
  });
  const messageContent: MessageContent[] = [{ type: 'text', text: userPrompt }];

  return {
    systemPrompt,
    userMessage: JSON.stringify(messageContent),
    toolDefinition: JSON.stringify(JOB_FIT_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: JOB_FIT_TOOL.name,
    maxTokens: AI_CONFIG.jobFit.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}
