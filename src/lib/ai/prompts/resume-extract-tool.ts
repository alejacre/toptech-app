import type { ToolDefinition } from './tool-type';

/**
 * Strict extraction schema. Every property is required because OpenAI strict
 * mode has no optionals: the model writes "" for a scalar it cannot find and []
 * for an empty list, and `normalizeResumeDocumentContent` turns those into
 * absent fields before the document is saved.
 */
const dateDescription = 'As written in the CV (e.g. "2021", "Mar 2022"). Empty string when not stated.';

export const RESUME_EXTRACT_TOOL: ToolDefinition = {
  name: 'extract_resume_document',
  strict: true,
  description:
    'Convert the raw text of a CV into a structured document. Copy facts as written; never invent, infer or embellish.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      header: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', description: 'Full name as written. Empty string when absent.' },
          headline: { type: 'string', description: 'Professional title under the name, if any.' },
          email: { type: 'string' },
          phone: { type: 'string' },
          location: { type: 'string', description: 'City / country as written.' },
          linkedin: { type: 'string', description: 'LinkedIn URL or handle as written.' },
          website: { type: 'string', description: 'Portfolio or personal site as written.' },
        },
        required: ['name', 'headline', 'email', 'phone', 'location', 'linkedin', 'website'],
      },
      summary: {
        type: 'string',
        description: 'The professional summary / profile paragraph, verbatim. Empty string when the CV has none.',
      },
      experiences: {
        type: 'array',
        description: 'Work experience entries in the order they appear.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            company: { type: 'string' },
            role: { type: 'string' },
            location: { type: 'string' },
            startDate: { type: 'string', description: dateDescription },
            endDate: { type: 'string', description: `${dateDescription} Keep "Present"-style wording verbatim.` },
            bullets: {
              type: 'array',
              items: { type: 'string' },
              description: 'One item per achievement or responsibility line, verbatim, without leading bullet glyphs.',
            },
          },
          required: ['company', 'role', 'location', 'startDate', 'endDate', 'bullets'],
        },
      },
      education: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            school: { type: 'string' },
            degree: { type: 'string' },
            field: { type: 'string' },
            startDate: { type: 'string', description: dateDescription },
            endDate: { type: 'string', description: dateDescription },
          },
          required: ['school', 'degree', 'field', 'startDate', 'endDate'],
        },
      },
      skills: { type: 'array', items: { type: 'string' }, description: 'Individual skills, one per item.' },
      languages: {
        type: 'array',
        items: { type: 'string' },
        description: 'Spoken languages with level as written (e.g. "English (C1)").',
      },
      certifications: { type: 'array', items: { type: 'string' } },
      customSections: {
        type: 'array',
        description:
          'Any other section the CV has (projects, publications, volunteering, awards...). Keep its original title.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string' },
            items: { type: 'array', items: { type: 'string' } },
          },
          required: ['title', 'items'],
        },
      },
    },
    required: [
      'header',
      'summary',
      'experiences',
      'education',
      'skills',
      'languages',
      'certifications',
      'customSections',
    ],
  },
};
