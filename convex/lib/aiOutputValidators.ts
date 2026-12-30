import { v } from 'convex/values';
import { cvAnalysisInputValidator } from './validators';
import { selfMapRoleValidator } from './selfMapValidators';

/**
 * Convex validators for the AI-produced part of each feature's save mutation.
 *
 * These are the real production constraint: only four features have a semantic
 * output gate, but every one of them has a strict `v.object` on its save
 * mutation, and Convex rejects both extra keys and a `null` where an optional is
 * declared. A payload that clears the model call but fails here means the job
 * reports success and the user still loses their analysis.
 *
 * Defined once here and imported by the mutations, so the model A/B harness can
 * score candidate models against the exact shape production will accept
 * (`convex/lib/convexShape.ts`), and `executeAiCall` can reject a payload that would not save.
 */

/** CV Roast: reuses the analysis validator the mutation already shared. */
export const cvRoastOutputValidator = cvAnalysisInputValidator;

/** Salary Radar: the `analysis` object the tool returns. */
export const salaryAnalysisOutputValidator = v.object({
  baseRange: v.object({ low: v.number(), median: v.number(), high: v.number() }),
  totalCompRange: v.object({ low: v.number(), high: v.number() }),
  byCompanyType: v.array(
    v.object({
      type: v.string(),
      baseRange: v.object({ low: v.number(), high: v.number() }),
      notes: v.string(),
    }),
  ),
  negotiationTips: v.array(v.string()),
  marketContext: v.string(),
  narrative: v.optional(v.string()),
  equityContext: v.optional(v.string()),
  disclaimer: v.optional(v.string()),
});

/** Brand Boost (LinkedIn): the `analysis` object the tool returns. */
export const linkedinAnalysisOutputValidator = v.object({
  overallScore: v.number(),
  sevenSecondVerdict: v.string(),
  subscores: v.object({
    firstImpression: v.number(),
    recruiterAppeal: v.number(),
    keywordOptimization: v.number(),
  }),
  sections: v.array(
    v.object({
      name: v.string(),
      score: v.number(),
      current: v.optional(v.string()),
      goods: v.array(v.string()),
      issues: v.array(v.string()),
      suggestions: v.array(v.string()),
    }),
  ),
  keywordAnalysis: v.object({
    found: v.array(v.string()),
    missing: v.array(v.string()),
    tip: v.string(),
  }),
  headlineSuggestions: v.array(v.string()),
  quickWins: v.array(
    v.object({
      action: v.string(),
      time: v.string(),
      impact: v.string(),
    }),
  ),
  visualAnalysis: v.optional(
    v.object({
      bannerScore: v.number(),
      bannerFeedback: v.string(),
      photoScore: v.number(),
      photoFeedback: v.string(),
      visualCoherence: v.number(),
      visualTip: v.string(),
    }),
  ),
  keywordDensity: v.optional(
    v.object({
      roleKeywords: v.array(
        v.object({
          keyword: v.string(),
          count: v.number(),
          density: v.number(),
        }),
      ),
      industryKeywords: v.array(
        v.object({
          keyword: v.string(),
          count: v.number(),
          density: v.number(),
        }),
      ),
      overallDensityScore: v.number(),
      recommendations: v.array(v.string()),
    }),
  ),
  benchmarks: v.optional(
    v.object({
      vsIndustryAverage: v.union(
        v.number(),
        v.literal('below'),
        v.literal('average'),
        v.literal('above'),
        v.literal('top'),
      ),
      vsTopPerformers: v.union(
        v.number(),
        v.literal('far'),
        v.literal('gaps'),
        v.literal('competitive'),
        v.literal('top'),
      ),
      strengths: v.array(v.string()),
      gaps: v.array(v.string()),
    }),
  ),
  rewrites: v.optional(
    v.object({
      headlines: v.array(v.string()),
      about: v.string(),
      experience: v.array(
        v.object({
          role: v.string(),
          company: v.string(),
          rewrite: v.string(),
        }),
      ),
    }),
  ),
  // Shown live and in the PDF export; persisted so history shows the same.
  networkingTips: v.optional(v.array(v.string())),
});

/** Mock Interview: the `analysis` object the tool returns. */
export const mockInterviewAnalysisOutputValidator = v.object({
  overallScore: v.number(),
  percentile: v.string(),
  verdict: v.string(),
  contentAnalysis: v.object({
    score: v.number(),
    relevance: v.string(),
    depth: v.string(),
    examples: v.string(),
    feedback: v.array(v.string()),
  }),
  structureAnalysis: v.object({
    score: v.number(),
    starMethod: v.string(),
    clarity: v.string(),
    flow: v.string(),
    feedback: v.array(v.string()),
  }),
  impactAnalysis: v.object({
    score: v.number(),
    metrics: v.string(),
    results: v.string(),
    learnings: v.string(),
    feedback: v.array(v.string()),
  }),
  companyFitAnalysis: v.object({
    score: v.number(),
    alignment: v.string(),
    values: v.array(v.string()),
    feedback: v.array(v.string()),
  }),
  improvements: v.array(
    v.object({
      category: v.string(),
      original: v.string(),
      improved: v.string(),
      tip: v.string(),
    }),
  ),
  improvedResponse: v.string(),
  actionItems: v.array(v.string()),
  // The tool always returns deliveryTips (it's `required` in MOCK_INTERVIEW_TOOL
  // and the summary UI renders it); optional here so older rows without it still load.
  deliveryTips: v.optional(v.string()),
});

/** Cover Letter: the tool's own fields; company/role/tone come from the request. */
export const coverLetterOutputValidator = v.object({
  letter: v.string(),
  keyMatches: v.array(v.string()),
  suggestions: v.array(v.string()),
});

/** Resume Builder: the tool's own fields; roastId and locale come from the request. */
export const resumeBuilderOutputValidator = v.object({
  sections: v.array(
    v.object({
      sectionName: v.string(),
      originalText: v.string(),
      improvedText: v.string(),
      tips: v.array(v.string()),
    }),
  ),
  atsKeywords: v.array(v.string()),
});

/** Resume extraction: the structured document body, shared with the `resumeDocuments` table. */
export { resumeDocumentContentValidator as resumeExtractOutputValidator } from './resumeDocumentValidators';

/** Resume assist: the surviving proposals after the per-proposal grounding gate. */
export const resumeAssistOutputValidator = v.object({
  proposals: v.array(v.object({ text: v.string(), rationale: v.string() })),
});

/** Questions before a rewrite; `suggestion`/`source` are empty when no material backs them. */
export const resumeQuestionsOutputValidator = v.object({
  questions: v.array(v.object({ question: v.string(), why: v.string(), suggestion: v.string(), source: v.string() })),
});

/** Job Fit: the tool's own fields; jobApplicationId comes from the request. */
export const jobFitOutputValidator = v.object({
  overallScore: v.number(),
  recommendation: v.string(),
  recommendationReasoning: v.string(),
  dimensions: v.array(
    v.object({
      key: v.string(),
      score: v.number(),
      reasoning: v.string(),
    }),
  ),
  gaps: v.array(v.string()),
  strengths: v.array(v.string()),
});

/** Both Self Mapping jobs (first map and recompute) answer with the same shape. */
export const selfMappingOutputValidator = v.object({
  roles: v.array(selfMapRoleValidator),
});
