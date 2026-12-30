/**
 * The AI feature modules under `src/lib/ai/features/`, re-exported under their
 * old address for the importers that still use it (the user MCP tools,
 * `src/lib/types`, `scripts/model-ab`). New code imports the feature module.
 */
export type { AiJobParams } from './features/job-params';
export type { SupportedLocale } from './prompts/cv-roast-prompts';
export type {
  BenchmarkLevel,
  CVRoastResponse,
  CoverLetterResponse,
  JobFitResponse,
  LinkedInReviewResponse,
  MockInterviewResponse,
  PercentileCategory,
  SalaryInsightsResponse,
  TopPerformerLevel,
} from './features/response-types';
export { buildCVRoastJobParams } from './features/cv-roast/params';
export { buildSalaryJobParams } from './features/salary/params';
export { buildCoverLetterJobParams } from './features/cover-letter/params';
export { buildResumeJobParams } from './features/resume-builder/params';
export { buildResumeExtractJobParams } from './features/resume-extract/params';
export { buildResumeAssistJobParams, buildResumeQuestionsJobParams } from './features/resume-assist/params';
export { buildLinkedInProfileJobParams, buildLinkedInScreenshotJobParams } from './features/linkedin/params';
export { buildOnboardingFollowUpJobParams, buildOnboardingProfileJobParams } from './features/onboarding/params';
export { buildExtractJobParams } from './features/extract-job';
export { buildJobFitJobParams } from './features/job-fit/params';
export { buildSelfMappingJobParams } from './features/self-mapping/params';
