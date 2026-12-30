import { AI_CONFIG } from '../../../constants/api';
import type { Locale } from '../../../../i18n/locales';
import {
  getOnboardingProfileSystemPrompt,
  getOnboardingProfileUserPrompt,
  getOnboardingFollowUpSystemPrompt,
  getOnboardingFollowUpUserPrompt,
} from '../../prompts/onboarding-prompts';
import { ONBOARDING_PROFILE_TOOL, ONBOARDING_FOLLOW_UP_TOOL } from '../../prompts/onboarding-tool';
import { AI_SAMPLING_TEMPERATURE, type AiJobParams } from '../job-params';

export function buildOnboardingProfileJobParams(options: {
  responses: Array<{ question: string; response: string; responseMethod: string }>;
  mode?: 'interview' | 'quick';
  locale?: Locale;
}): AiJobParams {
  const locale = options.locale ?? 'es';
  return {
    systemPrompt: getOnboardingProfileSystemPrompt(options.mode ?? 'interview', locale),
    userMessage: JSON.stringify([
      {
        type: 'text',
        text: getOnboardingProfileUserPrompt(options.responses, locale),
      },
    ]),
    toolDefinition: JSON.stringify(ONBOARDING_PROFILE_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: ONBOARDING_PROFILE_TOOL.name,
    maxTokens: AI_CONFIG.onboardingProfile.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}

export function buildOnboardingFollowUpJobParams(options: { initialResponse: string; locale?: Locale }): AiJobParams {
  const locale = options.locale ?? 'es';
  return {
    systemPrompt: getOnboardingFollowUpSystemPrompt(locale),
    userMessage: JSON.stringify([
      {
        type: 'text',
        text: getOnboardingFollowUpUserPrompt(options.initialResponse, locale),
      },
    ]),
    toolDefinition: JSON.stringify(ONBOARDING_FOLLOW_UP_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: ONBOARDING_FOLLOW_UP_TOOL.name,
    maxTokens: AI_CONFIG.onboardingFollowUp.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}
