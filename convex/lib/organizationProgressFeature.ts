import { ConvexError } from 'convex/values';

/**
 * Server-side activation gate for institutional progress sharing.
 *
 * Convex and Next.js have separate environments. This value must be set to
 * the exact string `true` in the Convex deployment; absent or any other value
 * keeps new grants and institutional reads disabled.
 */
export function isOrganizationProgressFeatureEnabled(): boolean {
  return process.env.ORGANIZATION_PROGRESS_ENABLED === 'true';
}

export function requireOrganizationProgressFeatureEnabled(): void {
  if (!isOrganizationProgressFeatureEnabled()) {
    throw new ConvexError('Organization progress sharing is disabled');
  }
}
