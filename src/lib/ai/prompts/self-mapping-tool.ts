export const SELF_MAPPING_TOOL = {
  name: 'submit_self_mapping',
  description:
    'Submit the roles the candidate can target today, each justified by evidence from their CV and filtered by their stated preferences.',
  input_schema: {
    type: 'object' as const,
    properties: {
      roles: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Job title as companies post it today, in the market language.' },
            fit: { type: 'number', description: 'Fit with the CV, 0-100.' },
            why: { type: 'string', description: 'One sentence: why this role fits this person.' },
            transferableSkills: {
              type: 'array',
              maxItems: 5,
              items: {
                type: 'object',
                properties: {
                  market: { type: 'string', description: 'The skill in the words job postings use.' },
                  evidence: { type: 'string', description: 'What the CV says that proves it.' },
                },
                required: ['market', 'evidence'],
              },
            },
            atsKeywords: { type: 'array', maxItems: 12, items: { type: 'string' } },
            salary: {
              type: 'object',
              description: 'Rough annual gross base range for this person in their market.',
              properties: {
                min: { type: 'number' },
                max: { type: 'number' },
                currencyCode: { type: 'string' },
              },
              required: ['min', 'max', 'currencyCode'],
            },
            companies: {
              type: 'array',
              maxItems: 5,
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  why: { type: 'string', description: 'Why this role fits there, one short sentence.' },
                },
                required: ['name', 'why'],
              },
            },
            contactTitles: {
              type: 'array',
              maxItems: 4,
              description: 'Job titles to look for at those companies. Never names of people.',
              items: { type: 'string' },
            },
          },
          required: [
            'title',
            'fit',
            'why',
            'transferableSkills',
            'atsKeywords',
            'salary',
            'companies',
            'contactTitles',
          ],
        },
      },
    },
    required: ['roles'],
  },
};
