import type { ToolDefinition } from './tool-type';

export const ONBOARDING_FOLLOW_UP_TOOL: ToolDefinition = {
  name: 'generate_onboarding_follow_ups',
  description: "Generate 2-3 conversational follow-up questions to learn about the user's professional profile.",
  input_schema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        description: "2-3 follow-up questions to understand the user's professional profile",
        items: {
          type: 'object',
          properties: {
            question: {
              type: 'string',
              description: 'The follow-up question to ask the user',
            },
            placeholder: {
              type: 'string',
              description: 'Example answer placeholder text to guide the user',
            },
          },
          required: ['question', 'placeholder'],
        },
        minItems: 2,
        maxItems: 3,
      },
    },
    required: ['questions'],
  },
};

export const ONBOARDING_PROFILE_TOOL: ToolDefinition = {
  name: 'generate_profile_summary',
  description:
    'Generate a professional profile summary and structured profile fields based on the onboarding conversation.',
  input_schema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description:
          'Professional profile summary in third person, up to 150 words, in the language the system prompt asks for',
      },
      structuredProfile: {
        type: 'object',
        description: 'Structured profile fields extracted from the conversation',
        properties: {
          sector: {
            type: 'string',
            description: 'Industry or sector (e.g. "Tech", "Finance", "Healthcare")',
          },
          seniorityLevel: {
            type: 'string',
            enum: ['junior', 'mid', 'senior', 'staff', 'manager', 'director', 'executive'],
            description: 'Seniority level',
          },
          yearsOfExperience: {
            type: 'number',
            description: 'Approximate years of professional experience',
          },
          primaryObjective: {
            type: 'string',
            enum: ['change_company', 'promotion', 'change_sector', 'first_job'],
            description: 'Main career objective',
          },
          painPoints: {
            type: 'array',
            items: { type: 'string' },
            description: 'Frustrations or challenges the user mentioned (up to 4)',
          },
          jobSearchStatus: {
            type: 'string',
            description: 'Job search status: "active", "open", "passive", "not_looking"',
          },
          keySkills: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Only skills the user explicitly named, never inferred from role, sector or level. Empty array if none.',
          },
          targetRole: {
            type: 'string',
            description: 'Target role or position they aspire to',
          },
        },
      },
    },
    required: ['summary', 'structuredProfile'],
  },
};
