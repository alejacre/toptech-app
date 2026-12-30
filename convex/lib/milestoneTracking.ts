import { v, type VLiteral } from 'convex/values';
import type { LegacyMilestoneKey, MilestoneType } from './milestoneValidators';

/**
 * Milestones the app completes by itself when the user runs a tool: the
 * personal default each type falls back to (its pre-template legacy key and
 * order) and the feature table whose first result completes it.
 */
export const TRACKED_MILESTONES = {
  cv: { legacyKey: 'cv_updated', featureTable: 'cvRoasts', sortOrder: 100 },
  linkedin: { legacyKey: 'linkedin_updated', featureTable: 'linkedinReviews', sortOrder: 200 },
} as const satisfies Partial<
  Record<
    MilestoneType,
    { legacyKey: LegacyMilestoneKey; featureTable: 'cvRoasts' | 'linkedinReviews'; sortOrder: number }
  >
>;

export type TrackableMilestoneType = keyof typeof TRACKED_MILESTONES;

export const TRACKED_TYPES = Object.keys(TRACKED_MILESTONES) as TrackableMilestoneType[];

export const trackableMilestoneTypeValidator = v.union(
  ...(TRACKED_TYPES.map((type) => v.literal(type)) as [
    VLiteral<TrackableMilestoneType>,
    ...VLiteral<TrackableMilestoneType>[],
  ]),
);

/** Personal milestones every user has unless a program template of the same type replaces them. */
export const PERSONAL_DEFAULTS = TRACKED_TYPES.map((type) => ({
  key: TRACKED_MILESTONES[type].legacyKey,
  type,
  sortOrder: TRACKED_MILESTONES[type].sortOrder,
}));

export function isTrackedType(type: MilestoneType): type is TrackableMilestoneType {
  return Object.prototype.hasOwnProperty.call(TRACKED_MILESTONES, type);
}

export function legacyKeyForType(type: MilestoneType): LegacyMilestoneKey | undefined {
  return isTrackedType(type) ? TRACKED_MILESTONES[type].legacyKey : undefined;
}

export function typeForLegacyKey(key: LegacyMilestoneKey): TrackableMilestoneType {
  return TRACKED_TYPES.find((type) => TRACKED_MILESTONES[type].legacyKey === key)!;
}
