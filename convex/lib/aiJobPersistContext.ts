import { v, type Infer } from 'convex/values';
import { selfMapDiscardedValidator, selfMapPreferencesValidator } from './selfMapValidators';

/**
 * Request fields a feature row needs besides the AI output, captured by the
 * Next.js route when it creates the job (`aiJobs.create` is bridge-gated, so
 * these values went through the route's zod schema). `completeJob` inserts the
 * feature row from this context plus the job's own result, so the persisted
 * analysis is always the one the model produced and a completed job always
 * spends its quota slot, whether or not the browser is still open.
 *
 * The context is cleared on the job's first terminal write: it holds career
 * data that is only needed until the row exists.
 */

const localeValidator = v.optional(v.string());
const jobApplicationIdValidator = v.optional(v.id('jobApplications'));

export const mockInterviewQuestionTypeValidator = v.union(
  v.literal('behavioral'),
  v.literal('case'),
  v.literal('technical'),
);

// The form data comes from the job's `salaryContext`.
const salaryContextValidator = v.object({
  feature: v.literal('salary'),
  jobApplicationId: jobApplicationIdValidator,
  locale: localeValidator,
});

const linkedinContextValidator = v.object({
  feature: v.literal('linkedin'),
  targetRole: v.optional(v.string()),
  hasImages: v.boolean(),
  // Raw profile text (PDF mode) for the deterministic keyword density.
  profileText: v.optional(v.string()),
  locale: localeValidator,
});

const coverLetterContextValidator = v.object({
  feature: v.literal('coverLetter'),
  company: v.string(),
  role: v.string(),
  jobDescription: v.optional(v.string()),
  cvContent: v.optional(v.string()),
  tone: v.string(),
  locale: v.string(),
  jobApplicationId: jobApplicationIdValidator,
});

const jobFitContextValidator = v.object({
  feature: v.literal('jobFit'),
  jobApplicationId: v.id('jobApplications'),
});

export const aiJobPersistContextValidator = v.union(
  v.object({
    feature: v.literal('cvRoast'),
    cvContent: v.string(),
    brutalityLevel: v.string(),
    targetRole: v.optional(v.string()),
    company: v.optional(v.string()),
    jobDescription: v.optional(v.string()),
    jobApplicationId: jobApplicationIdValidator,
    locale: localeValidator,
  }),
  salaryContextValidator,
  linkedinContextValidator,
  // Whole voice interview: the transcript is read from the session row, so
  // the analysed text is always the one the server stored.
  v.object({
    feature: v.literal('mockInterviewVoice'),
    voiceSessionId: v.id('voiceInterviewSessions'),
    jobApplicationId: jobApplicationIdValidator,
    locale: localeValidator,
  }),
  coverLetterContextValidator,
  jobFitContextValidator,
  v.object({
    feature: v.literal('selfMapping'),
    preferences: selfMapPreferencesValidator,
    locale: v.string(),
  }),
  // A recompute patches the existing map: `discarded` holds only the new
  // discards, appended to the map's own list on completion.
  v.object({
    feature: v.literal('selfMappingRefine'),
    selfMapId: v.id('selfMaps'),
    discarded: v.array(selfMapDiscardedValidator),
  }),
);

export type AiJobPersistContext = Infer<typeof aiJobPersistContextValidator>;

/**
 * The context of a synchronous user-MCP run (`aiJob.runSyncAndSave`), which
 * persists in Convex like a job does but has no job row: the four features the
 * MCP runs inline. A Job Fit for an application the user does not track yet
 * names the posting instead, and the application is created in the same
 * transaction as the fit, so a refused save leaves no orphan application.
 */
export const syncPersistContextValidator = v.union(
  salaryContextValidator,
  linkedinContextValidator,
  coverLetterContextValidator,
  jobFitContextValidator,
  v.object({
    feature: v.literal('jobFit'),
    newApplication: v.object({ company: v.string(), role: v.string(), jobDescription: v.string() }),
  }),
);

export type SyncPersistContext = Infer<typeof syncPersistContextValidator>;
