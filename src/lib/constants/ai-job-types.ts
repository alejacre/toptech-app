// No runtime imports: Convex bundles this module (`aiJobs.create`, the job
// persistence) and resolves no `@/` aliases; the routes and the user MCP read
// the same table.
import type { FeatureKey } from './plan-limits';

/**
 * Every AI job type `aiJobs.create` accepts, and what each one is. A type not
 * listed here is refused, so a client cannot run AI under an invented type.
 *
 * - `feature`: the product feature the job belongs to (its analytics and the
 *   quota it would bill). Sub-steps of a flow belong to none.
 * - `quota`: `featureUse` spends one use of `feature` when it completes (and a
 *   running one holds a slot); `none` spends nothing (the flow's own row or call
 *   caps it); `dailyCap` spends nothing but is capped per day
 *   (`RESUME_EXTRACTS_PER_DAY`).
 * - `resumeContext`, `salaryContext`, `persistContext`: whether `create` requires,
 *   allows or refuses that context for the type. A persistContext's `feature`
 *   is always the job type itself.
 * - `freePreview`: a Free-plan account gets the partial result
 *   (`src/lib/billing/free-preview.ts`).
 * - `titleTable`: the feature row that gets a generated session title.
 */
export const AI_JOB_TYPES = [
  'cvRoast',
  'salary',
  'linkedin',
  'coverLetter',
  'jobFit',
  'selfMapping',
  'selfMappingRefine',
  'mockInterviewVoice',
  'resumeBuilder',
  'resumeExtract',
  'resumeAssist',
  'resumeQuestions',
  'extractJob',
  'onboardingProfile',
  'onboardingFollowUp',
] as const;

export type AiJobType = (typeof AI_JOB_TYPES)[number];

type AiJobQuota = 'featureUse' | 'none' | 'dailyCap';
export type AiJobContextRule = 'required' | 'optional' | 'forbidden';
/** The feature tables whose rows get a generated session title. */
export const AI_JOB_TITLE_TABLES = ['cvRoasts', 'salaryAnalyses', 'linkedinReviews', 'mockInterviews'] as const;
export type AiJobTitleTable = (typeof AI_JOB_TITLE_TABLES)[number];

export interface AiJobTypeSpec {
  feature?: FeatureKey;
  quota: AiJobQuota;
  resumeContext: AiJobContextRule;
  salaryContext: AiJobContextRule;
  persistContext: AiJobContextRule;
  freePreview: boolean;
  titleTable?: AiJobTitleTable;
}

const SUB_STEP = {
  quota: 'none',
  resumeContext: 'forbidden',
  salaryContext: 'forbidden',
  persistContext: 'forbidden',
  freePreview: false,
} as const;

/** A report the user runs from a tool page: one use, saved as its feature row by `completeJob`. */
const REPORT = { ...SUB_STEP, quota: 'featureUse', persistContext: 'optional' } as const;

/** Mi CV: every assist bills `resumeBuilder` and carries the context its completion records. */
const RESUME_ASSIST = {
  ...SUB_STEP,
  feature: 'resumeBuilder',
  quota: 'featureUse',
  resumeContext: 'required',
} as const;

export const AI_JOB_TYPE_SPECS = {
  cvRoast: { ...REPORT, feature: 'cvRoast', freePreview: true, titleTable: 'cvRoasts' },
  // The form data the row stores travels as the job's salaryContext.
  salary: { ...REPORT, feature: 'salary', salaryContext: 'optional', titleTable: 'salaryAnalyses' },
  linkedin: { ...REPORT, feature: 'linkedin', freePreview: true, titleTable: 'linkedinReviews' },
  coverLetter: { ...REPORT, feature: 'coverLetter' },
  jobFit: { ...REPORT, feature: 'jobFit' },
  selfMapping: { ...REPORT, feature: 'selfMapping' },
  // A recompute after a discard patches the map, which already spent its use and caps its recomputes.
  selfMappingRefine: { ...SUB_STEP, feature: 'selfMapping', persistContext: 'required' },
  // The call itself bills minutes (voiceInterviews.ts); its analysis is free, one per finished call.
  mockInterviewVoice: {
    ...SUB_STEP,
    feature: 'mockInterview',
    persistContext: 'required',
    titleTable: 'mockInterviews',
  },
  // The legacy one-shot builder (user MCP only) bills like an assist when it carries the context.
  resumeBuilder: { ...RESUME_ASSIST, resumeContext: 'optional' },
  // Extracting or importing a CV never spends an assist.
  resumeExtract: { ...RESUME_ASSIST, quota: 'dailyCap' },
  resumeAssist: RESUME_ASSIST,
  resumeQuestions: RESUME_ASSIST,
  extractJob: SUB_STEP,
  onboardingProfile: SUB_STEP,
  onboardingFollowUp: SUB_STEP,
} as const satisfies Record<AiJobType, AiJobTypeSpec>;

export function isAiJobType(type: string): type is AiJobType {
  return Object.prototype.hasOwnProperty.call(AI_JOB_TYPE_SPECS, type);
}

function aiJobTypeSpec(type: AiJobType): AiJobTypeSpec {
  return AI_JOB_TYPE_SPECS[type];
}

/** The feature a job type belongs to (its analytics and quota), if any. */
export function featureForJobType(type: string): FeatureKey | undefined {
  return isAiJobType(type) ? aiJobTypeSpec(type).feature : undefined;
}

/** Job types whose completion spends one use of `feature`. */
export function jobTypesBilling(feature: FeatureKey): AiJobType[] {
  return AI_JOB_TYPES.filter((type) => {
    const spec: AiJobTypeSpec = AI_JOB_TYPE_SPECS[type];
    return spec.quota === 'featureUse' && spec.feature === feature;
  });
}

/** Features some job type spends a use of (minutes-metered `mockInterview` is not one). */
export function isUseBilledFeature(feature: FeatureKey): boolean {
  return jobTypesBilling(feature).length > 0;
}

export type FreePreviewJobType = {
  [K in AiJobType]: (typeof AI_JOB_TYPE_SPECS)[K] extends { freePreview: true } ? K : never;
}[AiJobType];

export const FREE_PREVIEW_JOB_TYPES = AI_JOB_TYPES.filter(
  (type): type is FreePreviewJobType => AI_JOB_TYPE_SPECS[type].freePreview,
);
