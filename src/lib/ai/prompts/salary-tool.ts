import type { ToolDefinition } from './tool-type';

export const SALARY_TOOL: ToolDefinition = {
  name: 'submit_salary_analysis',
  description: `Submit the complete salary analysis results after evaluating the profile.

MANDATORY: Every number must use the requested currency and pay period. baseRange is fixed base pay only; totalCompRange includes expected variable compensation and equity normalized to the same requested period. Keep base high/low <= 1.30 and total-comp high/low <= 1.40. Do not use any example market as a numeric anchor.`,
  input_schema: {
    type: 'object',
    properties: {
      baseRange: {
        type: 'object',
        description: 'Fixed base pay range in the requested currency and pay period',
        properties: {
          low: { type: 'number', description: 'Low end of base salary range' },
          median: { type: 'number', description: 'Median base salary' },
          high: { type: 'number', description: 'High end of base salary range' },
        },
        required: ['low', 'median', 'high'],
      },
      totalCompRange: {
        type: 'object',
        description:
          'Total compensation range for the same pay period (base + expected variable compensation + equity normalized to the requested period)',
        properties: {
          low: { type: 'number', description: 'Low end of total comp' },
          high: { type: 'number', description: 'High end of total comp' },
        },
        required: ['low', 'high'],
      },
      byCompanyType: {
        type: 'array',
        description: 'Salary breakdown by company type (min 3)',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', description: 'Company type (e.g., FAANG, Scale-up, Consultora)' },
            baseRange: {
              type: 'object',
              properties: {
                low: { type: 'number' },
                high: { type: 'number' },
              },
              required: ['low', 'high'],
            },
            notes: { type: 'string', description: 'Specific notes for this company type' },
          },
          required: ['type', 'baseRange', 'notes'],
        },
      },
      negotiationTips: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Profile-specific negotiation tips (min 4), highest impact first. The first states the base figure to ask for and the walk-away floor. Each tip: what to do, the exact phrase to say in quotes, and why it works for this profile (role, level, location, sector).',
      },
      marketContext: {
        type: 'string',
        description:
          '2-3 sentences: the drivers that move pay for this role, level, sector and city, and where this profile sits inside baseRange and why',
      },
      narrative: {
        type: 'string',
        description:
          'One short first-person script (4-6 sentences) the user can say in the negotiation: positioning, the figure to ask for and the leverage, built only from the inputs.',
      },
      equityContext: {
        type: 'string',
        description:
          'If equity is usual for this company type (Big Tech or scale-up), how it typically works and what to ask about (vesting, cliff, refreshers), as general practice, never as the terms of a named company. Empty string if not applicable.',
      },
      disclaimer: {
        type: 'string',
        description:
          'Mandatory disclaimer indicating these are estimates and recommending verification with Glassdoor, Levels.fyi, LinkedIn Salary, etc.',
      },
    },
    required: [
      'baseRange',
      'totalCompRange',
      'byCompanyType',
      'negotiationTips',
      'marketContext',
      'narrative',
      'disclaimer',
    ],
  },
};
