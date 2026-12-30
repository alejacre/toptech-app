import type { OrganizationProgressScope } from '../../src/lib/constants/organization-progress';
import {
  APPLICATION_ACTIVITY_SOURCES,
  getProgressDataCompleteness,
  summarizeProgressApplications,
  summarizeProgressJourney,
  summarizeProgressPreparation,
  TOOL_ACTIVITY_SOURCES,
  type ProgressActivityMap,
  type ProgressActivitySummary,
  type ProgressApplicationSummary,
  type ProgressDataCompleteness,
  type ProgressJourneySummary,
  type ProgressPreparationSummary,
} from './studentProgressAggregation';

export const PERSONAL_MILESTONE_KEYS = ['cv_updated', 'linkedin_updated'] as const;

type ToolActivityItem = {
  count: number;
  latestAt: number | null;
  truncated: boolean;
};

type PersonalMilestoneRow = {
  key?: (typeof PERSONAL_MILESTONE_KEYS)[number];
  templateId?: string;
  organizationId?: string;
  cohortId?: string;
  status: 'available' | 'in_progress' | 'completed' | 'waived';
  startedAt?: number;
  completedAt?: number;
  updatedAt?: number;
};

export type OrganizationMilestoneProgress = {
  completedCount: number;
  totalCount: number;
  progressPercent: number;
  milestones: Array<{
    key: (typeof PERSONAL_MILESTONE_KEYS)[number];
    status: 'not_started' | 'available' | 'in_progress' | 'completed' | 'waived';
    startedAt?: number;
    completedAt?: number;
    updatedAt?: number;
  }>;
};

export type OrganizationProgressSummary = {
  journeyProgress?: ProgressJourneySummary;
  toolActivity?: {
    cv: ToolActivityItem;
    linkedin: ToolActivityItem;
    salary: ToolActivityItem;
    interview: ToolActivityItem;
    coverLetter: ToolActivityItem;
    resume: ToolActivityItem;
    dataCompleteness: ProgressDataCompleteness;
  };
  applicationProgress?: ProgressApplicationSummary &
    ProgressPreparationSummary & {
      latestAt: number | null;
      dataCompleteness: ProgressDataCompleteness;
    };
  milestoneProgress?: OrganizationMilestoneProgress;
};

export type OrganizationProgressUserSummary = {
  hasProfile: boolean;
  skippedOnboarding: boolean;
  profileCreatedAt: number | null;
  profileUpdatedAt: number | null;
};

function toToolActivity(summary: ProgressActivitySummary): ToolActivityItem {
  return {
    count: summary.count,
    latestAt: summary.latestCreatedAt,
    truncated: summary.truncated,
  };
}

export function summarizePersonalMilestones(rows: readonly PersonalMilestoneRow[]): OrganizationMilestoneProgress {
  const byKey = new Map<(typeof PERSONAL_MILESTONE_KEYS)[number], PersonalMilestoneRow>();
  for (const row of rows) {
    if (!row.key || row.templateId !== undefined || row.organizationId !== undefined || row.cohortId !== undefined) {
      continue;
    }
    const current = byKey.get(row.key);
    if (!current || (row.updatedAt ?? 0) >= (current.updatedAt ?? 0)) {
      byKey.set(row.key, row);
    }
  }
  const milestones = PERSONAL_MILESTONE_KEYS.map((key) => {
    const row = byKey.get(key);
    return {
      key,
      status: row?.status ?? ('not_started' as const),
      startedAt: row?.startedAt,
      completedAt: row?.completedAt,
      updatedAt: row?.updatedAt,
    };
  });
  const completedCount = milestones.filter(
    (milestone) => milestone.status === 'completed' || milestone.status === 'waived',
  ).length;

  return {
    completedCount,
    totalCount: PERSONAL_MILESTONE_KEYS.length,
    progressPercent: Math.round((completedCount / PERSONAL_MILESTONE_KEYS.length) * 100),
    milestones,
  };
}

export function buildOrganizationProgressSummary(args: {
  user: OrganizationProgressUserSummary;
  activities: ProgressActivityMap | null;
  milestoneProgress: OrganizationMilestoneProgress | null;
  scopes: readonly OrganizationProgressScope[];
}): OrganizationProgressSummary {
  const { user, activities, milestoneProgress } = args;
  const scopeSet = new Set(args.scopes);
  const needsPreparation = scopeSet.has('journey_progress') || scopeSet.has('application_progress');
  const preparation = activities && needsPreparation ? summarizeProgressPreparation(activities) : null;
  const result: OrganizationProgressSummary = {};

  if (scopeSet.has('journey_progress') && activities && preparation) {
    result.journeyProgress = summarizeProgressJourney(user, activities, preparation);
  }

  if (scopeSet.has('tool_activity') && activities) {
    result.toolActivity = {
      cv: toToolActivity(activities.cv),
      linkedin: toToolActivity(activities.linkedin),
      salary: toToolActivity(activities.salary),
      interview: toToolActivity(activities.interview),
      coverLetter: toToolActivity(activities.coverLetter),
      resume: toToolActivity(activities.resume),
      dataCompleteness: getProgressDataCompleteness(activities, TOOL_ACTIVITY_SOURCES),
    };
  }

  if (scopeSet.has('application_progress') && activities && preparation) {
    result.applicationProgress = {
      ...summarizeProgressApplications(activities.jobs.jobs),
      ...preparation,
      latestAt: activities.jobs.latestUpdatedAt,
      dataCompleteness: getProgressDataCompleteness(activities, APPLICATION_ACTIVITY_SOURCES),
    };
  }

  if (scopeSet.has('milestone_progress') && milestoneProgress) {
    result.milestoneProgress = milestoneProgress;
  }

  return result;
}
