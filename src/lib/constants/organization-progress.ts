/**
 * Versioned contract for sharing aggregated career progress with organizations.
 *
 * Keep this module import-free so it can be reused by the Convex backend.
 */
export const ORGANIZATION_PROGRESS_CONSENT_VERSION = '2026-08-19';
export const ORGANIZATION_PROGRESS_PURPOSE = 'educational_support_and_cohort_follow_up';

export const ORGANIZATION_PROGRESS_SCOPES = [
  'journey_progress',
  'tool_activity',
  'application_progress',
  'milestone_progress',
] as const;

export type OrganizationProgressScope = (typeof ORGANIZATION_PROGRESS_SCOPES)[number];

export function normalizeOrganizationProgressScopes(
  scopes: readonly OrganizationProgressScope[],
): OrganizationProgressScope[] {
  const requested = new Set(scopes);
  return ORGANIZATION_PROGRESS_SCOPES.filter((scope) => requested.has(scope));
}

export function organizationProgressScopesEqual(
  left: readonly OrganizationProgressScope[],
  right: readonly OrganizationProgressScope[],
): boolean {
  const normalizedLeft = normalizeOrganizationProgressScopes(left);
  const normalizedRight = normalizeOrganizationProgressScopes(right);
  return (
    normalizedLeft.length === normalizedRight.length &&
    normalizedLeft.every((scope, index) => scope === normalizedRight[index])
  );
}
