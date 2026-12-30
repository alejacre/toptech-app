import type { Id } from '../_generated/dataModel';

export const PROGRESS_ACTIVITY_LIMIT = 8;
export const PROGRESS_ACTIVITY_SOURCES = [
  'cv',
  'linkedin',
  'jobs',
  'salary',
  'interview',
  'coverLetter',
  'resume',
] as const;
export const PREPARATION_ACTIVITY_SOURCES = ['cv', 'salary', 'interview', 'coverLetter', 'resume'] as const;
export const TOOL_ACTIVITY_SOURCES = ['cv', 'linkedin', 'salary', 'interview', 'coverLetter', 'resume'] as const;
export const APPLICATION_ACTIVITY_SOURCES = ['jobs', ...PREPARATION_ACTIVITY_SOURCES] as const;

export type ProgressActivitySource = (typeof PROGRESS_ACTIVITY_SOURCES)[number];
export type ProgressNextStep =
  | 'complete_onboarding'
  | 'review_cv'
  | 'review_linkedin'
  | 'add_job_application'
  | 'prepare_application'
  | 'continue_applications';

type ProgressActivityRow = {
  createdAt: number;
  updatedAt?: number;
  jobApplicationId?: Id<'jobApplications'>;
};

export type ProgressJobSummary = {
  id: string;
  status: string;
};

export type ProgressActivitySummary = {
  source: ProgressActivitySource;
  count: number;
  truncated: boolean;
  earliestCreatedAt: number | null;
  latestCreatedAt: number | null;
  latestUpdatedAt: number | null;
  jobs: ProgressJobSummary[];
  linkedJobIds: string[];
};

export type ProgressActivityMap = Record<ProgressActivitySource, ProgressActivitySummary>;

export type ProgressDataCompleteness = 'complete' | 'truncated';

export type ProgressJourneySummary = {
  activationStatus: 'activated' | 'not_started';
  activatedAt: number | null;
  lastActivityAt: number | null;
  onboardingStatus: 'completed' | 'skipped' | 'not_started';
  nextStep: ProgressNextStep;
  dataCompleteness: ProgressDataCompleteness;
};

export type ProgressApplicationSummary = {
  total: number;
  active: number;
  applied: number;
  interviewing: number;
  offers: number;
  closed: number;
};

export type ProgressPreparationSummary = {
  jobsWithPreparation: number;
  fullyPreparedJobs: number;
  maxCompletedSteps: number;
};

export function summarizeProgressActivity(
  source: ProgressActivitySource,
  rows: ProgressActivityRow[],
  jobs: Array<{ _id: Id<'jobApplications'>; status: string }> = [],
): ProgressActivitySummary {
  const includedRows = rows.slice(0, PROGRESS_ACTIVITY_LIMIT);
  const createdAt = includedRows.map((row) => row.createdAt);
  const updatedAt = includedRows.map((row) => row.updatedAt ?? row.createdAt);

  return {
    source,
    count: includedRows.length,
    truncated: rows.length > PROGRESS_ACTIVITY_LIMIT,
    earliestCreatedAt: createdAt.length > 0 ? Math.min(...createdAt) : null,
    latestCreatedAt: createdAt.length > 0 ? Math.max(...createdAt) : null,
    latestUpdatedAt: updatedAt.length > 0 ? Math.max(...updatedAt) : null,
    jobs: jobs.slice(0, PROGRESS_ACTIVITY_LIMIT).map((job) => ({
      id: job._id.toString(),
      status: job.status,
    })),
    linkedJobIds: includedRows.flatMap((row) => (row.jobApplicationId ? [row.jobApplicationId.toString()] : [])),
  };
}

export function getProgressDataCompleteness(
  activities: ProgressActivityMap,
  sources: readonly ProgressActivitySource[] = PROGRESS_ACTIVITY_SOURCES,
): ProgressDataCompleteness {
  return sources.some((source) => activities[source].truncated) ? 'truncated' : 'complete';
}

export function summarizeProgressPreparation(activities: ProgressActivityMap): ProgressPreparationSummary {
  const jobIds = new Set(activities.jobs.jobs.map((job) => job.id));
  const preparationByJob = new Map<string, Set<ProgressActivitySource>>();

  for (const source of PREPARATION_ACTIVITY_SOURCES) {
    for (const jobId of activities[source].linkedJobIds) {
      if (!jobIds.has(jobId)) continue;
      const steps = preparationByJob.get(jobId) ?? new Set<ProgressActivitySource>();
      steps.add(source);
      preparationByJob.set(jobId, steps);
    }
  }

  const counts = [...jobIds].map((jobId) => preparationByJob.get(jobId)?.size ?? 0);
  return {
    jobsWithPreparation: counts.filter((count) => count > 0).length,
    fullyPreparedJobs: counts.filter((count) => count === PREPARATION_ACTIVITY_SOURCES.length).length,
    maxCompletedSteps: Math.max(0, ...counts),
  };
}

export function summarizeProgressApplications(jobs: ProgressJobSummary[]): ProgressApplicationSummary {
  return {
    total: jobs.length,
    active: jobs.filter((job) => job.status !== 'closed').length,
    applied: jobs.filter((job) => job.status === 'applied').length,
    interviewing: jobs.filter((job) => job.status === 'interview' || job.status === 'interviewing').length,
    offers: jobs.filter((job) => job.status === 'offer').length,
    closed: jobs.filter((job) => job.status === 'closed').length,
  };
}

export function summarizeProgressJourney(
  user: {
    hasProfile: boolean;
    skippedOnboarding: boolean;
    profileCreatedAt: number | null;
    profileUpdatedAt: number | null;
  },
  activities: ProgressActivityMap,
  preparation: ProgressPreparationSummary,
): ProgressJourneySummary {
  const dataCompleteness = getProgressDataCompleteness(activities);
  const activityCreatedAt = [
    user.profileCreatedAt,
    ...PROGRESS_ACTIVITY_SOURCES.map((source) => activities[source].earliestCreatedAt),
  ].filter((timestamp): timestamp is number => typeof timestamp === 'number');
  const activityUpdatedAt = [
    user.profileUpdatedAt,
    ...PROGRESS_ACTIVITY_SOURCES.map((source) => activities[source].latestUpdatedAt),
  ].filter((timestamp): timestamp is number => typeof timestamp === 'number');
  const hasActivity = activityCreatedAt.length > 0;

  let nextStep: ProgressNextStep = 'continue_applications';
  if (!user.hasProfile) nextStep = 'complete_onboarding';
  else if (activities.cv.count === 0) nextStep = 'review_cv';
  else if (activities.linkedin.count === 0) nextStep = 'review_linkedin';
  else if (activities.jobs.count === 0) nextStep = 'add_job_application';
  else if (preparation.maxCompletedSteps < PREPARATION_ACTIVITY_SOURCES.length) nextStep = 'prepare_application';

  let onboardingStatus: ProgressJourneySummary['onboardingStatus'] = 'not_started';
  if (user.hasProfile) onboardingStatus = 'completed';
  else if (user.skippedOnboarding) onboardingStatus = 'skipped';

  return {
    activationStatus: hasActivity ? 'activated' : 'not_started',
    activatedAt: dataCompleteness === 'complete' && hasActivity ? Math.min(...activityCreatedAt) : null,
    lastActivityAt: activityUpdatedAt.length > 0 ? Math.max(...activityUpdatedAt) : null,
    onboardingStatus,
    nextStep,
    dataCompleteness,
  };
}
