import type { MutationCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { internal } from '../_generated/api';
import { countRow } from './tableCounts';
import { isCountedRow, type CountedTable } from './tables';

/**
 * What follows the insert of one feature row, in one table: the per-user and
 * total counts the admin pages read (`tableCounts`), the first-use badge
 * (`achievements.checkAndAward`) and the onboarding milestone it completes
 * (`milestones.completeForFeatureUse`). Job Fit, Self Mapping and Mi CV
 * documents have no badge or milestone of their own.
 */
const FEATURE_ROW_EFFECTS = {
  cvRoasts: { achievement: 'cvRoast', milestone: 'cv' },
  salaryAnalyses: { achievement: 'salary' },
  linkedinReviews: { achievement: 'brandBoost', milestone: 'linkedin' },
  mockInterviews: { achievement: 'mockInterview' },
  coverLetters: { achievement: 'coverLetter' },
  generatedResumes: { achievement: 'resume' },
  jobFitResults: {},
  selfMaps: {},
  resumeDocuments: {},
} as const satisfies Partial<Record<CountedTable, { achievement?: AchievementTrigger; milestone?: 'cv' | 'linkedin' }>>;

type AchievementTrigger = 'cvRoast' | 'coverLetter' | 'salary' | 'mockInterview' | 'resume' | 'brandBoost';

export type FeatureRowTable = keyof typeof FEATURE_ROW_EFFECTS;

/**
 * Schedules them right after the insert's transaction commits, in a mutation
 * of their own: the total counter is one row every user's save writes, and the
 * badge check reads the user's whole history, so inside the save they made
 * every concurrent save conflict and retry (the AI job's finalize included).
 */
export async function afterFeatureRowInserted(
  ctx: MutationCtx,
  table: FeatureRowTable,
  userId: Id<'users'>,
): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.featureRowEffects.apply, { table, userId });
}

/** The effects themselves; `featureRowEffects.apply` runs them. */
export async function applyFeatureRowEffects(
  ctx: MutationCtx,
  table: FeatureRowTable,
  userId: Id<'users'>,
): Promise<void> {
  const effects: { achievement?: AchievementTrigger; milestone?: 'cv' | 'linkedin' } = FEATURE_ROW_EFFECTS[table];
  await countRow(ctx, table, 1, userId);
  if (effects.achievement) await awardAchievement(ctx, userId, effects.achievement);
  if (effects.milestone) {
    await ctx.runMutation(internal.milestones.completeForFeatureUse, { userId, type: effects.milestone });
  }
}

export const FEATURE_ROW_TABLES = Object.keys(FEATURE_ROW_EFFECTS) as FeatureRowTable[];

/**
 * What follows the insert of one Mi CV assist: its per-user and total counts
 * (the admin's Mi CV column), unless it is a CV extraction, which is no use.
 */
export async function afterResumeAssistInserted(
  ctx: MutationCtx,
  row: Pick<Doc<'resumeAssists'>, 'userId' | 'kind'>,
): Promise<void> {
  if (!isCountedRow('resumeAssists', row)) return;
  await countRow(ctx, 'resumeAssists', 1, row.userId);
}

/** A badge earned by something other than the first row of a table (a CV extracted into Mi CV). */
export async function awardAchievement(
  ctx: MutationCtx,
  userId: Id<'users'>,
  trigger: AchievementTrigger,
): Promise<void> {
  await ctx.runMutation(internal.achievements.checkAndAward, { userId, trigger });
}
