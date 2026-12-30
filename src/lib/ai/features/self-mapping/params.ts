import { AI_CONFIG } from '../../../constants/api';
import type { Locale } from '../../../../i18n/locales';
import { SELF_MAPPING_TOOL } from '../../prompts/self-mapping-tool';
import {
  getSelfMappingSystemPrompt,
  getSelfMappingUserPrompt,
  type SelfMappingPreferences,
} from '../../prompts/self-mapping-prompts';
import type { DiscardedRole } from '../../../self-mapping/normalize';
import { AI_SAMPLING_TEMPERATURE, appendProfileContext, type AiJobParams, type MessageContent } from '../job-params';

/** Self Mapping, the first map and every recompute after a discard (same prompt, more discards). */
export function buildSelfMappingJobParams(options: {
  locale: Locale;
  cv: string;
  preferences: SelfMappingPreferences;
  discarded: DiscardedRole[];
  keep?: string[];
  newRoles?: number;
  profileContext?: string;
}): AiJobParams {
  const { profileContext, ...prompt } = options;
  const messageContent: MessageContent[] = [{ type: 'text', text: getSelfMappingUserPrompt(prompt) }];
  return {
    systemPrompt: appendProfileContext(getSelfMappingSystemPrompt(options.locale), profileContext),
    userMessage: JSON.stringify(messageContent),
    toolDefinition: JSON.stringify(SELF_MAPPING_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: SELF_MAPPING_TOOL.name,
    maxTokens: AI_CONFIG.selfMapping.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}
