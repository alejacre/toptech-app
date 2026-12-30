import type { Infer } from 'convex/values';
import type {
  coverLetterOutputValidator,
  cvRoastOutputValidator,
  jobFitOutputValidator,
  mockInterviewAnalysisOutputValidator,
  resumeBuilderOutputValidator,
  salaryAnalysisOutputValidator,
} from '../../../../convex/lib/aiOutputValidators';
import type { LinkedInHeadline } from '../utils/linkedin-headline';

/**
 * What each feature's tool answers, as the save mutation accepts it: the Convex
 * output validators are the contract, so these types are derived from them.
 * Only the enums the validators store as plain strings are narrowed here, to the
 * values the tool schemas allow and the result views switch on.
 */

export type PercentileCategory = 'very_competitive' | 'competitive' | 'needs_improvement' | 'needs_rework';
export type BenchmarkLevel = 'below' | 'average' | 'above' | 'top';
export type TopPerformerLevel = 'far' | 'gaps' | 'competitive' | 'top';
type QuickWinImpact = 'critical' | 'high' | 'medium';
type JobFitRecommendation = 'strong_apply' | 'apply' | 'apply_with_caveats' | 'consider' | 'skip';
type JobFitDimensionKey =
  'skills_match' | 'experience_fit' | 'culture_alignment' | 'growth_potential' | 'compensation_fit';

type CvRoastOutput = Infer<typeof cvRoastOutputValidator>;
export type CVRoastResponse = Omit<CvRoastOutput, 'percentile' | 'quickWins'> & {
  percentile: PercentileCategory;
  quickWins: Array<Omit<CvRoastOutput['quickWins'][number], 'impact'> & { impact: QuickWinImpact }>;
};

/** The tool requires `narrative` and `disclaimer`; the validator keeps them optional for older rows. */
export type SalaryInsightsResponse = Infer<typeof salaryAnalysisOutputValidator> & {
  narrative: string;
  disclaimer: string;
};

/**
 * The raw LinkedIn tool output the live view renders. Not the saved shape:
 * `prepareLinkedInAnalysisForSave` turns it into `linkedinAnalysisOutputValidator`.
 */
export interface LinkedInReviewResponse {
  overallScore: number;
  sevenSecondVerdict: string;
  subscores: {
    firstImpression: number;
    recruiterAppeal: number;
    keywordOptimization: number;
  };
  sections: Array<{
    name: string;
    score: number;
    current?: string;
    goods: string[];
    issues: string[];
    suggestions: string[];
  }>;
  keywordAnalysis: {
    found: string[];
    missing: string[];
    tip: string;
  };
  quickWins: Array<{
    action: string;
    time: string;
    impact: string;
  }>;
  visualAnalysis?: {
    bannerScore: number;
    bannerFeedback: string;
    photoScore: number;
    photoFeedback: string;
    visualCoherence: number;
    visualTip: string;
  };
  keywordDensity?: {
    roleKeywords: Array<{ keyword: string; count: number; density: number }>;
    totalWords?: number;
    overallDensityScore: number;
    recommendations?: string[];
    industryKeywords?: Array<{ keyword: string; count: number; density: number }>;
  };
  benchmarks?: {
    vsIndustryAverage: BenchmarkLevel;
    vsTopPerformers: TopPerformerLevel;
    strengths: string[];
    gaps: string[];
  };
  rewrites?: {
    /** Objects from the model; saved rows (`linkedinReviews`) store the text only. See `LinkedInHeadline`. */
    headlines: LinkedInHeadline[];
    about: string;
    experience: Array<{ role: string; company: string; rewrite: string }>;
  };
  networkingTips?: string[];
}

export type MockInterviewResponse = Omit<Infer<typeof mockInterviewAnalysisOutputValidator>, 'percentile'> & {
  percentile: PercentileCategory;
};

export type CoverLetterResponse = Infer<typeof coverLetterOutputValidator>;

export type ResumeBuilderResponse = Infer<typeof resumeBuilderOutputValidator>;

type JobFitOutput = Infer<typeof jobFitOutputValidator>;
export type JobFitResponse = Omit<JobFitOutput, 'recommendation' | 'dimensions'> & {
  recommendation: JobFitRecommendation;
  dimensions: Array<Omit<JobFitOutput['dimensions'][number], 'key'> & { key: JobFitDimensionKey }>;
};
