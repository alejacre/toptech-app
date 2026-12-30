import type { ToolDefinition } from './tool-type';

/**
 * Strict tool use prevents the pseudo-XML tool input observed on large CV
 * analyses. Anthropic's SDK type does not expose `strict` yet, so mirror the
 * established LinkedIn/Resume Builder pattern and keep every object closed.
 */
export const CV_ROAST_TOOL: ToolDefinition = {
  name: 'submit_cv_analysis',
  strict: true,
  description: `Submit the complete CV analysis results after evaluating the resume.

The shape below is a SKELETON, not content to reuse. Every value in your response
must come from the CV you were given: the placeholders are deliberately generic so
that copying them is obviously wrong. "current", "before", "rewrite" and "after"
must quote or paraphrase the candidate's own words only.

{
  "atsScore": {
    "score": 45,
    "keywordsFound": ["<keyword present in the CV>"],
    "keywordsMissing": ["<keyword the posting wants and the CV lacks>"],
    "formatIssues": ["<format problem observed in the CV>"]
  },
  "overallScore": 52,
  "percentile": "needs_improvement",
  "sixSecondVerdict": "<one blunt sentence about the whole CV>",
  "sections": [
    {
      "name": "<section name as titled in the CV>",
      "score": 40,
      "current": "<line copied verbatim from that section>",
      "verdict": "<why that line underperforms>",
      "rewrite": "<same facts, sharper wording, nothing added>"
    }
  ],
  "hardTruths": ["<uncomfortable truth about the CV, no invented facts>"],
  "quickWins": [
    {
      "title": "<short label>",
      "action": "<what the candidate should do>",
      "before": "<line copied verbatim from the CV>",
      "after": "<improved line using only facts already in that line>",
      "impact": "critical"
    }
  ],
  "recruiterPerspective": "<what a recruiter concludes after six seconds>",
  "methodologyScores": {
    "atsCompatibility": 18,
    "firstImpression": 12,
    "contentAchievements": 14,
    "professionalism": 8
  }
}`,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      atsScore: {
        type: 'object',
        additionalProperties: false,
        description: 'ATS compatibility analysis',
        properties: {
          score: { type: 'number', description: 'ATS compatibility score 0-100' },
          keywordsFound: {
            type: 'array',
            items: { type: 'string' },
            description: 'Keywords found in the CV relevant to the target role',
          },
          keywordsMissing: {
            type: 'array',
            items: { type: 'string' },
            description: 'Important keywords missing from the CV',
          },
          formatIssues: {
            type: 'array',
            items: { type: 'string' },
            description: 'Format issues that might affect ATS parsing',
          },
        },
        required: ['score', 'keywordsFound', 'keywordsMissing', 'formatIssues'],
      },
      overallScore: {
        type: 'number',
        description: 'Overall CV quality score 0-100',
      },
      percentile: {
        type: 'string',
        enum: ['very_competitive', 'competitive', 'needs_improvement', 'needs_rework'],
        description:
          'CV competitiveness level: very_competitive (top tier), competitive (solid), needs_improvement (gaps), needs_rework (major issues)',
      },
      sixSecondVerdict: {
        type: 'string',
        description: 'What a recruiter thinks in the first 6 seconds',
      },
      sections: {
        type: 'array',
        description: 'Analysis of each CV section',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', description: 'Section name (Resumen, Experiencia, etc.)' },
            score: { type: 'number', description: 'Section score 0-100' },
            verdict: { type: 'string', description: 'Analysis of the section' },
            current: { type: 'string', description: 'Current text from the CV (optional)' },
            rewrite: {
              type: 'string',
              description: 'Copy-ready improved version based on existing content only; never include placeholders',
            },
          },
          required: ['name', 'score', 'verdict'],
        },
      },
      hardTruths: {
        type: 'array',
        items: { type: 'string' },
        description: 'Hard truths about the CV, ordered by impact',
      },
      quickWins: {
        type: 'array',
        description: 'Quick improvements ordered by impact',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            action: { type: 'string', description: 'Detailed explanation of the change' },
            after: {
              type: 'string',
              description: 'Copy-ready result using supported facts only; never include placeholders',
            },
            impact: {
              type: 'string',
              enum: ['critical', 'high', 'medium'],
              description: 'Impact level of this change',
            },
            title: { type: 'string', description: 'Short title (max 6 words)' },
            before: {
              type: 'string',
              description: 'Exact text from CV, or empty if suggesting new content (optional)',
            },
          },
          required: ['action', 'after', 'impact'],
        },
      },
      recruiterPerspective: {
        type: 'string',
        description: '2-3 paragraphs of what a recruiter really thinks about this CV',
      },
      methodologyScores: {
        type: 'object',
        additionalProperties: false,
        description: 'Score breakdown by methodology pillar (must sum to ~overallScore)',
        properties: {
          atsCompatibility: { type: 'number', description: 'ATS scan score (0-30)' },
          firstImpression: { type: 'number', description: '6-second test score (0-25)' },
          contentAchievements: { type: 'number', description: 'Content quality score (0-30)' },
          professionalism: { type: 'number', description: 'Professionalism score (0-15)' },
        },
        required: ['atsCompatibility', 'firstImpression', 'contentAchievements', 'professionalism'],
      },
    },
    required: [
      'atsScore',
      'overallScore',
      'percentile',
      'sixSecondVerdict',
      'sections',
      'hardTruths',
      'quickWins',
      'recruiterPerspective',
      'methodologyScores',
    ],
  },
};
