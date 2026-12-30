export const JOB_FIT_TOOL = {
  name: 'evaluate_job_fit',
  description:
    'Evaluate and score the fit between a candidate CV and a job posting across 5 weighted dimensions (skills_match 35%, experience_fit 30%, growth_potential 15%, culture_alignment 10%, compensation_fit 10%).',
  input_schema: {
    type: 'object' as const,
    properties: {
      overallScore: {
        type: 'number',
        description: 'Overall fit score (0-100). Weighted average of dimensions, excluding any scored -1.',
      },
      recommendation: {
        type: 'string',
        enum: ['strong_apply', 'apply', 'apply_with_caveats', 'consider', 'skip'],
        description: 'strong_apply: 80+, apply: 65-79, apply_with_caveats: 50-64, consider: 35-49, skip: <35',
      },
      recommendationReasoning: {
        type: 'string',
        description: 'One sentence explaining the recommendation in plain language.',
      },
      dimensions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: {
              type: 'string',
              enum: ['skills_match', 'experience_fit', 'culture_alignment', 'growth_potential', 'compensation_fit'],
            },
            score: {
              type: 'number',
              description:
                'Score 0-100, or -1 if there is no data for it (skills_match and experience_fit are -1 without a CV).',
            },
            reasoning: {
              type: 'string',
              description: '1-2 sentences naming the posting requirement and the CV evidence, or what is missing.',
            },
          },
          required: ['key', 'score', 'reasoning'],
        },
        minItems: 5,
        maxItems: 5,
      },
      gaps: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Missing requirements, most decisive first: what is missing, why it matters here, how to close or show it. Max 5.',
      },
      strengths: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Matches as "requirement → CV evidence", most relevant first. Only facts written in the CV. Max 5.',
      },
    },
    required: ['overallScore', 'recommendation', 'recommendationReasoning', 'dimensions', 'gaps', 'strengths'],
  },
};
