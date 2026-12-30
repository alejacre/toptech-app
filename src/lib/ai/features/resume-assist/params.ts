import { AI_CONFIG } from '../../../constants/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import {
  getResumeAssistSystemPrompt,
  getResumeAssistUserPrompt,
  type ResumeAssistInput,
} from '../../prompts/resume-assist-prompts';
import {
  getResumeQuestionsSystemPrompt,
  getResumeQuestionsUserPrompt,
  type ResumeQuestionsInput,
} from '../../prompts/resume-questions-prompts';
import { RESUME_ASSIST_TOOL } from '../../prompts/resume-assist-tool';
import { RESUME_QUESTIONS_TOOL } from '../../prompts/resume-questions-tool';
import { AI_SAMPLING_TEMPERATURE, type AiJobParams } from '../job-params';

/** 1-3 grounded rewrites of one document field. One assist of quota. */
export function buildResumeAssistJobParams(
  input: ResumeAssistInput,
  documentId: Id<'resumeDocuments'>,
  locale: string = 'es',
  /** The questions job that already paid for this rewrite. */
  prepaidByJobId?: Id<'aiJobs'>,
): AiJobParams {
  return {
    systemPrompt: getResumeAssistSystemPrompt(
      locale,
      input.kind,
      input.target,
      Boolean(input.material?.length || input.answers?.length),
    ),
    userMessage: JSON.stringify([{ type: 'text', text: getResumeAssistUserPrompt(input, locale) }]),
    toolDefinition: JSON.stringify(RESUME_ASSIST_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: RESUME_ASSIST_TOOL.name,
    maxTokens: AI_CONFIG.resumeAssist.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
    resumeContext: {
      documentId,
      target: input.target,
      kind: input.kind,
      ...(prepaidByJobId ? { prepaidByJobId } : {}),
    },
  };
}

/** The questions asked before a rewrite; it pays the assist, the rewrite that uses them is free. */
export function buildResumeQuestionsJobParams(
  input: ResumeQuestionsInput,
  documentId: Id<'resumeDocuments'>,
  locale: string = 'es',
): AiJobParams {
  return {
    systemPrompt: getResumeQuestionsSystemPrompt(locale),
    userMessage: JSON.stringify([{ type: 'text', text: getResumeQuestionsUserPrompt(input, locale) }]),
    toolDefinition: JSON.stringify(RESUME_QUESTIONS_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: RESUME_QUESTIONS_TOOL.name,
    maxTokens: AI_CONFIG.resumeQuestions.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
    resumeContext: { documentId, target: input.target, kind: 'questions' },
  };
}
