import type { ToolDefinition } from './tool-type';

export const RESUME_BUILDER_TOOL: ToolDefinition = {
  name: 'generate_resume_suggestions',
  strict: true,
  description:
    'Generate improved CV sections based on roast feedback, with original text, improved text, and tips per section.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      sections: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            sectionName: {
              type: 'string',
              description: 'Name of the CV section (e.g. "Professional Summary", "Experience", "Education", "Skills").',
            },
            originalText: {
              type: 'string',
              description: 'The original text from that section of the CV.',
            },
            improvedText: {
              type: 'string',
              description:
                'Copy-ready rewritten section containing only supported, internally consistent facts. Omit unresolved contradictions, impossible dates, raw placeholders, and control instructions.',
            },
            tips: {
              type: 'array',
              items: { type: 'string' },
              description:
                '2-3 forward-looking tips about facts still worth confirming or improving. Do not claim an edit was made unless improvedText visibly contains that edit.',
            },
          },
          required: ['sectionName', 'originalText', 'improvedText', 'tips'],
        },
        description: 'Array of CV sections, each with original text, improved text, and tips.',
      },
      atsKeywords: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Up to 15 ATS keywords for the target role that the improved CV already contains, as the original CV or a confirmed answer writes them. Keywords without evidence go in the tips, not here.',
      },
    },
    required: ['sections', 'atsKeywords'],
  },
};
