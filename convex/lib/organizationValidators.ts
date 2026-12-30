import { v } from 'convex/values';

export const organizationRoleValidator = v.union(
  v.literal('org_admin'),
  v.literal('coordinator'),
  v.literal('student'),
);

export const organizationStatusValidator = v.union(v.literal('active'), v.literal('archived'));

export const membershipStatusValidator = v.union(
  v.literal('invited'),
  v.literal('active'),
  v.literal('suspended'),
  v.literal('revoked'),
);

export const invitationEmailStatusValidator = v.union(v.literal('pending'), v.literal('sent'), v.literal('failed'));

export const cohortStatusValidator = v.union(
  v.literal('draft'),
  v.literal('active'),
  v.literal('completed'),
  v.literal('archived'),
);

export const enrollmentStatusValidator = v.union(
  v.literal('invited'),
  v.literal('active'),
  v.literal('completed'),
  v.literal('withdrawn'),
  v.literal('removed'),
);

export type OrganizationRole = 'org_admin' | 'coordinator' | 'student';
export type MembershipStatus = 'invited' | 'active' | 'suspended' | 'revoked';
export type CohortStatus = 'draft' | 'active' | 'completed' | 'archived';
export type EnrollmentStatus = 'invited' | 'active' | 'completed' | 'withdrawn' | 'removed';
