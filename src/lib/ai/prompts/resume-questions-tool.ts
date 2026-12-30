import type { ToolDefinition } from './tool-type';

/** At most three questions: enough to find the missing facts, few enough to answer in a minute. */
export const RESUME_QUESTIONS_MAX = 3;

export const RESUME_QUESTIONS_TOOL: ToolDefinition = {
  name: 'ask_resume_questions',
  strict: true,
  description:
    'Ask the person up to 3 short questions whose answers would make one CV text concrete (figures, scope, tools, outcomes). Never ask about protected personal data.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      questions: {
        type: 'array',
        description: 'Zero to three questions, most valuable first. An empty list when the text is already concrete.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            question: { type: 'string', description: 'One short, specific question, in the language of the CV.' },
            why: { type: 'string', description: 'Half a sentence on what the answer adds for a recruiter.' },
            suggestion: {
              type: 'string',
              description:
                'A likely answer copied from <material> or the CV when one is there, otherwise an empty string. Never guessed.',
            },
          },
          required: ['question', 'why', 'suggestion'],
        },
      },
    },
    required: ['questions'],
  },
};
