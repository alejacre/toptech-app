import { v } from 'convex/values';

export const milestoneTypeValidator = v.union(v.literal('cv'), v.literal('linkedin'), v.literal('certification'));

export const legacyMilestoneKeyValidator = v.union(v.literal('cv_updated'), v.literal('linkedin_updated'));

export const storedMilestoneStatusValidator = v.union(
  v.literal('available'),
  v.literal('in_progress'),
  v.literal('completed'),
  v.literal('waived'),
);

export const milestoneProgressStatusValidator = v.union(
  v.literal('locked'),
  v.literal('available'),
  v.literal('in_progress'),
  v.literal('completed'),
  v.literal('waived'),
);

export const milestoneSourceValidator = v.union(
  v.literal('manual'),
  v.literal('student'),
  v.literal('org_admin'),
  v.literal('migration'),
);

export const milestoneEvidenceTypeValidator = v.union(
  v.literal('note'),
  v.literal('url'),
  v.literal('external_reference'),
);

export const milestoneAuditActorRoleValidator = v.union(v.literal('student'), v.literal('org_admin'));

export const milestoneAuditEventValidator = v.union(
  v.literal('created'),
  v.literal('transition'),
  v.literal('evidence_updated'),
);

export type MilestoneType = 'cv' | 'linkedin' | 'certification';
export type LegacyMilestoneKey = 'cv_updated' | 'linkedin_updated';
export type StoredMilestoneStatus = 'available' | 'in_progress' | 'completed' | 'waived';
export type MilestoneProgressStatus = 'locked' | StoredMilestoneStatus;
export type MilestoneSource = 'manual' | 'student' | 'org_admin' | 'migration';
export type MilestoneEvidenceType = 'note' | 'url' | 'external_reference';
