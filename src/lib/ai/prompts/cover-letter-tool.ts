import type { ToolDefinition } from './tool-type';

export const COVER_LETTER_TOOL: ToolDefinition = {
  name: 'generate_cover_letter',
  description: 'Generate a tailored cover letter with key matches and improvement suggestions.',
  input_schema: {
    type: 'object' as const,
    properties: {
      letter: {
        type: 'string',
        description:
          'The full cover letter, ready to send. Plain text, no markdown, no placeholders. Every fact about the person comes from the CV.',
      },
      keyMatches: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Up to 5 items, each "posting requirement → evidence from the CV", strongest first. Only supported matches; empty when there is no CV or no posting.',
      },
      suggestions: {
        type: 'array',
        items: { type: 'string' },
        description:
          '2-3 suggestions ordered by impact: what to do and why it raises the interview odds for this role (missing number to add, uncovered requirement, or the next TOPTECH step).',
      },
    },
    required: ['letter', 'keyMatches', 'suggestions'],
  },
};
