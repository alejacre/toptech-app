import { v } from 'convex/values';

export const organizationProgressScopeValidator = v.union(
  v.literal('journey_progress'),
  v.literal('tool_activity'),
  v.literal('application_progress'),
  v.literal('milestone_progress'),
);

export const organizationProgressConsentStatusValidator = v.union(v.literal('granted'), v.literal('revoked'));

export const organizationProgressConsentEventActionValidator = v.union(
  v.literal('granted'),
  v.literal('updated'),
  v.literal('revoked'),
  v.literal('revoked_all'),
);

export const institutionalReaderRoleValidator = v.union(v.literal('org_admin'), v.literal('coordinator'));
