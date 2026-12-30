import type { ToolDefinition } from './tool-type';
import { LINKEDIN_HEADLINE_FOCUSES } from '../utils/linkedin-headline';

/**
 * `strict: true` enables grammar-constrained sampling: Claude's tool input is
 * forced to conform to `input_schema` at the token level. This is the durable
 * fix for the intermittent claude-sonnet-5 corruption where the model emitted
 * the tool call as pseudo-XML (`<parameter name="...">`) instead of JSON,
 * scrambling every nested field (see convex/lib/toolOutputHealth.ts).
 *
 * Strict mode (GA on the standard messages endpoint) imposes a JSON-Schema
 * subset  -  the schema below is written to satisfy it:
 *   - every object declares `additionalProperties: false`
 *   - no `maxItems` and no `minItems` other than 0/1 (count limits moved to
 *     prose in descriptions)
 *   - optional properties (those absent from `required`) are listed AFTER the
 *     required ones on every object
 * The SDK's non-beta `Tool` type doesn't yet surface `strict`, so we widen it.
 */
export const LINKEDIN_TOOL: ToolDefinition = {
  name: 'submit_linkedin_analysis',
  strict: true,
  description: `Submit the complete LinkedIn profile analysis results.

Example response structure (illustrative only: write every text in the language the instructions ask for, and every fact in a real response comes from the profile):
{
  "overallScore": 62,
  "sevenSecondVerdict": "Generic headline: \"Software Engineer at Acme Corp\" says neither what you build nor which role you fit.",
  "subscores": { "firstImpression": 55, "recruiterAppeal": 60, "keywordOptimization": 48 },
  "sections": [
    {
      "name": "Headline",
      "score": 45,
      "goods": ["Includes the current role"],
      "issues": ["\"Software Engineer at Acme Corp\" has no keyword of the target role: you do not show up in Backend Engineer searches"],
      "suggestions": ["Add your specialty and the stack already in your experience", "How many requests per second does the service you maintain handle?"],
      "current": "Software Engineer at Acme Corp"
    }
  ],
  "rewrites": {
    "headlines": [
      { "text": "Backend Engineer | Java & Go | Distributed systems at Acme Corp", "focus": "search" },
      { "text": "Backend Engineer maintaining the Acme Corp payments platform", "focus": "authority" },
      { "text": "I build reliable payment APIs in Java and Go", "focus": "engagement" }
    ],
    "about": "Full rewritten About section ready to copy, using only facts from the profile...",
    "experience": [
      { "role": "Software Engineer", "company": "Acme Corp", "rewrite": "Rewritten description, same facts and level of involvement, no invented figures..." }
    ]
  },
  "keywordAnalysis": {
    "found": ["Java", "backend"],
    "missing": ["Kubernetes", "microservices"],
    "tip": "Put the keywords you already use at work in the headline and the About"
  },
  "benchmarks": {
    "vsIndustryAverage": "average",
    "vsTopPerformers": "gaps",
    "strengths": ["Clear backend stack in the experience"],
    "gaps": ["No posts or visible activity"]
  },
  "networkingTips": ["Message fintech Engineering Managers in Madrid with a note about the payments service you maintain"],
  "quickWins": [
    { "action": "Use the first proposed headline, the search-oriented one", "time": "2 min", "impact": "HIGH" },
    { "action": "Run your CV through CV Roast to align it with the new headline", "time": "10 min", "impact": "MEDIUM" }
  ]
}`,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      overallScore: {
        type: 'number',
        description: 'Overall LinkedIn profile quality score 0-100',
      },
      sevenSecondVerdict: {
        type: 'string',
        description: 'What a recruiter thinks in the first 7 seconds - direct and blunt',
      },
      subscores: {
        type: 'object',
        additionalProperties: false,
        description:
          'REQUIRED. Score breakdown that powers the on-screen "Desglose de puntuación". You MUST return all three fields as integers 0-100, derived from the scoring weights.',
        properties: {
          firstImpression: {
            type: 'number',
            description:
              'REQUIRED integer 0-100. First impression: headline and top of the profile, plus photo and banner only when an image was provided.',
          },
          recruiterAppeal: {
            type: 'number',
            description: 'REQUIRED integer 0-100. How appealing the profile is to a recruiter.',
          },
          keywordOptimization: {
            type: 'number',
            description: 'REQUIRED integer 0-100. Keyword / LinkedIn-SEO optimization.',
          },
        },
        required: ['firstImpression', 'recruiterAppeal', 'keywordOptimization'],
      },
      sections: {
        type: 'array',
        description: 'Analysis of each LinkedIn profile section (max 2-3 items per array field)',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: {
              type: 'string',
              description:
                'Section name (Headline, About, Featured, Experience, Skills, URL; Photo and Banner only when an image of the profile was provided)',
            },
            score: { type: 'number', description: 'Section score 0-100' },
            goods: {
              type: 'array',
              items: { type: 'string' },
              description: 'What works well (max 3)',
            },
            issues: {
              type: 'array',
              items: { type: 'string' },
              description: 'Problems, each quoting the profile text and saying what it costs with recruiters (max 3)',
            },
            suggestions: {
              type: 'array',
              items: { type: 'string' },
              description: 'Specific recommendations (max 3)',
            },
            current: { type: 'string', description: 'Current content if available (optional)' },
          },
          required: ['name', 'score', 'goods', 'issues', 'suggestions'],
        },
      },
      rewrites: {
        type: 'object',
        additionalProperties: false,
        description: 'Copy-paste ready rewrites',
        properties: {
          headlines: {
            type: 'array',
            description: 'Exactly 3 headline alternatives, each with a specific focus',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                text: { type: 'string', description: 'Headline text (max 220 chars)' },
                focus: {
                  type: 'string',
                  enum: [...LINKEDIN_HEADLINE_FOCUSES],
                  description: 'Focus: search (keyword-optimized), authority (credibility), engagement (hook)',
                },
              },
              required: ['text', 'focus'],
            },
          },
          about: {
            type: 'string',
            description: 'Complete About section rewritten, ready to copy. Adapt length to role and available content.',
          },
          experience: {
            type: 'array',
            description: 'Rewritten experience entries',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                role: { type: 'string' },
                company: { type: 'string' },
                rewrite: {
                  type: 'string',
                  description:
                    'Rewritten description using only facts from the profile: no invented or estimated figures',
                },
              },
              required: ['role', 'company', 'rewrite'],
            },
          },
        },
        required: ['headlines', 'about', 'experience'],
      },
      keywordAnalysis: {
        type: 'object',
        additionalProperties: false,
        description: 'Keyword presence analysis',
        properties: {
          found: {
            type: 'array',
            items: { type: 'string' },
            description: 'Keywords present in the profile',
          },
          missing: {
            type: 'array',
            items: { type: 'string' },
            description: 'Important keywords missing for the target role',
          },
          tip: {
            type: 'string',
            description: 'How to incorporate missing keywords',
          },
        },
        required: ['found', 'missing', 'tip'],
      },
      benchmarks: {
        type: 'object',
        additionalProperties: false,
        description: 'Qualitative comparison with industry benchmarks',
        properties: {
          vsIndustryAverage: {
            type: 'string',
            enum: ['below', 'average', 'above', 'top'],
            description: 'How this profile compares to the industry average',
          },
          vsTopPerformers: {
            type: 'string',
            enum: ['far', 'gaps', 'competitive', 'top'],
            description: 'How this profile compares to top 10% performers',
          },
          strengths: {
            type: 'array',
            items: { type: 'string' },
            description: 'Competitive advantages (max 2)',
          },
          gaps: {
            type: 'array',
            items: { type: 'string' },
            description: 'Gaps vs competition (max 2)',
          },
        },
        required: ['vsIndustryAverage', 'vsTopPerformers', 'strengths', 'gaps'],
      },
      networkingTips: {
        type: 'array',
        items: { type: 'string' },
        description: '2-3 networking actions specific to the target role and this profile',
      },
      quickWins: {
        type: 'array',
        description: 'Quick improvements ordered by impact (max 4); the last one is the next step in TOPTECH',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            action: { type: 'string', description: 'Specific action to take' },
            time: { type: 'string', description: 'Estimated time' },
            impact: {
              type: 'string',
              enum: ['HIGH', 'MEDIUM', 'LOW'],
            },
          },
          required: ['action', 'time', 'impact'],
        },
      },
      visualAnalysis: {
        type: 'object',
        additionalProperties: false,
        description: 'Visual analysis. Only when an image of the profile was provided; omit it otherwise',
        properties: {
          bannerScore: { type: 'number', description: 'Banner quality 0-100' },
          bannerFeedback: { type: 'string' },
          photoScore: { type: 'number', description: 'Photo quality 0-100' },
          photoFeedback: { type: 'string' },
          visualCoherence: { type: 'number', description: 'Visual coherence 0-100' },
          visualTip: { type: 'string' },
        },
        required: ['bannerScore', 'bannerFeedback', 'photoScore', 'photoFeedback', 'visualCoherence', 'visualTip'],
      },
    },
    required: [
      'overallScore',
      'sevenSecondVerdict',
      'subscores',
      'sections',
      'rewrites',
      'keywordAnalysis',
      'benchmarks',
      'networkingTips',
      'quickWins',
    ],
  },
};
