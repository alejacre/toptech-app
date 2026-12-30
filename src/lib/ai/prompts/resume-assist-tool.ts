import type { ToolDefinition } from './tool-type';

/** One assist returns up to three alternatives for a single text; the user accepts or rejects each. */
export const RESUME_ASSIST_MAX_PROPOSALS = 3;

export const RESUME_ASSIST_TOOL: ToolDefinition = {
  name: 'propose_resume_rewrites',
  strict: true,
  description:
    'Propose 1-3 alternative rewrites of one resume text. Each rewrite may only use facts present in the document; never invent metrics, dates, employers, tools or outcomes.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      proposals: {
        type: 'array',
        description: 'Between 1 and 3 alternatives, strongest first. Fewer is better than padding.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            text: {
              type: 'string',
              description:
                'The rewritten text, copy-ready, in the language of the document, replacing the target text in full.',
            },
            rationale: {
              type: 'string',
              description:
                'One short sentence on what this version changes and why it matters to a recruiter for this role; may end with one short question asking for a missing detail. Under 250 characters. Never instructions to edit the text.',
            },
          },
          required: ['text', 'rationale'],
        },
      },
    },
    required: ['proposals'],
  },
};
