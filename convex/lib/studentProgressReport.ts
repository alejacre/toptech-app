import { makeFunctionReference } from 'convex/server';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import {
  PROGRESS_ACTIVITY_LIMIT,
  PROGRESS_ACTIVITY_SOURCES,
  summarizeProgressApplications,
  summarizeProgressJourney,
  summarizeProgressPreparation,
  type ProgressActivityMap,
  type ProgressActivitySource,
  type ProgressActivitySummary,
  type ProgressApplicationSummary,
  type ProgressDataCompleteness,
  type ProgressNextStep,
  type ProgressPreparationSummary,
} from './studentProgressAggregation';

export const STUDENT_REPORT_MAX_USERS = 25;
export const STUDENT_REPORT_ACTIVITY_LIMIT = PROGRESS_ACTIVITY_LIMIT;
export const STUDENT_REPORT_DOCUMENTS_PER_STUDENT =
  2 + PROGRESS_ACTIVITY_SOURCES.length * (PROGRESS_ACTIVITY_LIMIT + 1);
export const STUDENT_REPORT_QUERIES_PER_STUDENT = 1 + PROGRESS_ACTIVITY_SOURCES.length;
export const STUDENT_REPORT_MAX_DOCUMENTS = 1 + STUDENT_REPORT_MAX_USERS * STUDENT_REPORT_DOCUMENTS_PER_STUDENT;

export type StudentReportUserSummary = {
  userId: Id<'users'>;
  email: string | null;
  accountCreatedAt: number | null;
  skippedOnboarding: boolean;
  profileCreatedAt: number | null;
  profileUpdatedAt: number | null;
  hasProfile: boolean;
};

export type StudentProgressReportRow = {
  userId: Id<'users'>;
  email: string | null;
  accountCreatedAt: number | null;
  activationStatus: 'activated' | 'not_started';
  activatedAt: number | null;
  lastActivityAt: number | null;
  onboardingStatus: 'completed' | 'skipped' | 'not_started';
  cv: { count: number; latestAt: number | null };
  linkedin: { count: number; latestAt: number | null };
  applications: ProgressApplicationSummary;
  preparation: ProgressPreparationSummary;
  dataCompleteness: ProgressDataCompleteness;
  nextStep: ProgressNextStep;
};

export type StudentProgressReportResult = {
  requestedCount: number;
  foundCount: number;
  missingCount: number;
  maxUsers: number;
  readBudget: {
    activityDocumentsPerSource: number;
    maxDocuments: number;
  };
  rows: StudentProgressReportRow[];
};

export type StudentAttentionReason =
  Exclude<StudentProgressReportRow['nextStep'], 'continue_applications'> | 'inactive' | 'incomplete_data';

export type StudentAttention = {
  status: 'needs_attention' | 'on_track' | 'unknown';
  reasons: StudentAttentionReason[];
};

const getStudentProgressReportUserRef = makeFunctionReference<
  'query',
  { userId: Id<'users'> },
  StudentReportUserSummary | null
>('admin:getStudentProgressReportUser');
export const getStudentProgressReportActivityRef = makeFunctionReference<
  'query',
  { userId: Id<'users'>; source: ProgressActivitySource },
  ProgressActivitySummary
>('admin:getStudentProgressReportActivity');

function buildStudentProgressReportRow(
  user: StudentReportUserSummary,
  activities: ProgressActivitySummary[],
): StudentProgressReportRow {
  const activityBySource = Object.fromEntries(
    activities.map((activity) => [activity.source, activity]),
  ) as ProgressActivityMap;
  const preparation = summarizeProgressPreparation(activityBySource);
  const journey = summarizeProgressJourney(user, activityBySource, preparation);

  return {
    userId: user.userId,
    email: user.email,
    accountCreatedAt: user.accountCreatedAt,
    activationStatus: journey.activationStatus,
    activatedAt: journey.activatedAt,
    lastActivityAt: journey.lastActivityAt,
    onboardingStatus: journey.onboardingStatus,
    cv: {
      count: activityBySource.cv.count,
      latestAt: activityBySource.cv.latestCreatedAt,
    },
    linkedin: {
      count: activityBySource.linkedin.count,
      latestAt: activityBySource.linkedin.latestCreatedAt,
    },
    applications: summarizeProgressApplications(activityBySource.jobs.jobs),
    preparation,
    dataCompleteness: journey.dataCompleteness,
    nextStep: journey.nextStep,
  };
}

/**
 * Loads compact progress rows for pre-authorized user IDs. Callers own
 * authorization; this helper only fans out to the bounded internal queries so
 * sensitive source content never leaves the data layer.
 */
export async function loadStudentProgressReportRows(
  ctx: ActionCtx,
  userIds: Id<'users'>[],
): Promise<StudentProgressReportRow[]> {
  const rows: StudentProgressReportRow[] = [];
  for (const userId of userIds) {
    const user = await ctx.runQuery(getStudentProgressReportUserRef, { userId });
    if (!user) continue;

    const activities = await Promise.all(
      PROGRESS_ACTIVITY_SOURCES.map((source) => ctx.runQuery(getStudentProgressReportActivityRef, { userId, source })),
    );
    rows.push(buildStudentProgressReportRow(user, activities));
  }
  return rows;
}

export function getStudentAttention(row: StudentProgressReportRow, inactiveBefore: number | null): StudentAttention {
  if (row.dataCompleteness === 'truncated') {
    return {
      status: 'unknown',
      reasons: ['incomplete_data'],
    };
  }

  const reasons: StudentAttentionReason[] = [];
  if (row.nextStep !== 'continue_applications') {
    reasons.push(row.nextStep);
  }
  if (inactiveBefore !== null && (row.lastActivityAt === null || row.lastActivityAt < inactiveBefore)) {
    reasons.push('inactive');
  }
  return {
    status: reasons.length > 0 ? 'needs_attention' : 'on_track',
    reasons,
  };
}
