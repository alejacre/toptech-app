/**
 * Per-feature limits of each billing plan.
 *
 * Keep this module import-free: the Convex backend enforces these tables
 * (`convex/lib/billingHelpers.ts`) and the browser bundles them for the
 * pricing cards (`PLAN_LIMITS_DISPLAY` in `./billing.ts`).
 */

export type FeatureKey =
  'cvRoast' | 'salary' | 'linkedin' | 'mockInterview' | 'coverLetter' | 'resumeBuilder' | 'jobFit' | 'selfMapping';

/** The `userLimits` column that holds an admin override for each feature. */
export type FeatureLimitField =
  | 'cvRoastLimit'
  | 'salaryLimit'
  | 'linkedinLimit'
  | 'mockInterviewLimit'
  | 'coverLetterLimit'
  | 'resumeBuilderLimit'
  | 'jobFitLimit'
  | 'selfMappingLimit';

export const FEATURE_LIMIT_FIELDS: Record<FeatureKey, FeatureLimitField> = {
  cvRoast: 'cvRoastLimit',
  salary: 'salaryLimit',
  linkedin: 'linkedinLimit',
  mockInterview: 'mockInterviewLimit',
  coverLetter: 'coverLetterLimit',
  resumeBuilder: 'resumeBuilderLimit',
  jobFit: 'jobFitLimit',
  selfMapping: 'selfMappingLimit',
};

// `resumeBuilder` counts per-field AI assists (a proposal on one field), not
// documents, so its ceilings are an order of magnitude above the whole-report
// features. Extracting or importing a CV never counts (see
// convex/lib/billingHelpers.ts), so Free gets three real proposals.
//
// `mockInterview` is MINUTES of voice interview, not uses: the realtime voice
// call bills per second (see convex/lib/voiceQuota.ts), so the ceiling is time.
//
// Free is a one-off lifetime trial. CV Roast and Brand Boost return a partial
// result on Free (src/lib/billing/free-preview.ts); extracting a CV into Mi CV
// does not spend a resumeBuilder assist.
export const FREE_PLAN_PER_FEATURE_LIMITS: Record<FeatureKey, number> = {
  cvRoast: 1,
  salary: 1,
  linkedin: 1,
  // 3 minutes in all, over as many calls as it takes; each call is capped at what is left.
  mockInterview: 3,
  coverLetter: 0,
  resumeBuilder: 3,
  jobFit: 2,
  selfMapping: 1,
};

export const BASIC_PLAN_PER_FEATURE_LIMITS: Record<FeatureKey, number> = {
  cvRoast: 5,
  salary: 10,
  linkedin: 5,
  mockInterview: 20,
  coverLetter: 10,
  resumeBuilder: 30,
  jobFit: 10,
  selfMapping: 3,
};

export const PRO_MONTHLY_PER_FEATURE_LIMITS: Record<FeatureKey, number> = {
  cvRoast: 8,
  salary: 8,
  linkedin: 8,
  mockInterview: 20,
  coverLetter: 8,
  resumeBuilder: 60,
  jobFit: 15,
  selfMapping: 5,
};

export const PREMIUM_PLAN_PER_FEATURE_LIMITS: Record<FeatureKey, number> = {
  cvRoast: 24,
  salary: 24,
  linkedin: 24,
  mockInterview: 120,
  coverLetter: 24,
  resumeBuilder: 150,
  jobFit: 30,
  selfMapping: 10,
};

export const ELITE_PLAN_PER_FEATURE_LIMITS: Record<FeatureKey, number> = {
  cvRoast: 60,
  salary: 90,
  linkedin: 45,
  mockInterview: 300,
  jobFit: 999,
  coverLetter: 90,
  resumeBuilder: 250,
  selfMapping: 30,
};

/**
 * A timed licence ("licencia de 2 h", `live_pass`): advanced model for the two
 * hours of a talk, counted from the licence's start (convex/lib/timedLicenses.ts).
 */
export const LIVE_PASS_PER_FEATURE_LIMITS: Record<FeatureKey, number> = {
  cvRoast: 3,
  salary: 3,
  linkedin: 3,
  mockInterview: 10,
  coverLetter: 3,
  resumeBuilder: 10,
  jobFit: 3,
  selfMapping: 1,
};

/**
 * Least voice time left to start a call (30 s of interview + 60 s to close).
 * The server refuses a reservation below it; the setup screen and the pricing
 * counters read it so they show the same "no time left".
 */
export const VOICE_MIN_CALL_SECONDS = 90;

/**
 * CV extractions into Mi CV allowed per user in a rolling day. Extracting is
 * free (it is not one of the resumeBuilder assists), so this is what keeps it
 * from being an unmetered model call.
 */
export const RESUME_EXTRACTS_PER_DAY = 10;
