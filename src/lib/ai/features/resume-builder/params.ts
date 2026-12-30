import { AI_CONFIG } from '../../../constants/api';
import {
  getResumeBuilderSystemPrompt,
  getResumeBuilderUserPrompt,
  type ResumeBuilderLocale,
  type ResumeBuilderInput,
} from '../../prompts/resume-builder-prompts';
import { RESUME_BUILDER_TOOL } from '../../prompts/resume-builder-tool';
import { AI_SAMPLING_TEMPERATURE, appendProfileContext, type AiJobParams } from '../job-params';

export function buildResumeJobParams(
  input: ResumeBuilderInput,
  locale: ResumeBuilderLocale = 'es',
  referenceDate: Date = new Date(),
): AiJobParams {
  const systemPrompt = getResumeBuilderSystemPrompt(locale);

  return {
    systemPrompt: appendProfileContext(systemPrompt, input.profileContext),
    userMessage: JSON.stringify([
      {
        type: 'text',
        text: getResumeBuilderUserPrompt(input, locale, referenceDate),
      },
    ]),
    toolDefinition: JSON.stringify(RESUME_BUILDER_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: RESUME_BUILDER_TOOL.name,
    maxTokens: AI_CONFIG.resumeBuilder.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
    // Still reachable from the user MCP; bills as one assist like the web flow.
    resumeContext: { target: 'document', kind: 'improve' },
  };
}
