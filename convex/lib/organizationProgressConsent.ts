import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import {
  normalizeOrganizationProgressScopes,
  ORGANIZATION_PROGRESS_CONSENT_VERSION,
  type OrganizationProgressScope,
} from '../../src/lib/constants/organization-progress';

type DbCtx = MutationCtx | QueryCtx;

/**
 * Consent-state primitives shared by every institutional progress reader.
 * `organizationProgress.ts` owns the consent lifecycle; the cohort progress
 * report joins the same rows through these helpers instead of duplicating the
 * effectiveness rules.
 */
export function listCurrentConsentRows(ctx: DbCtx, userId: Id<'users'>, organizationId: Id<'organizations'>) {
  return ctx.db
    .query('organizationProgressConsents')
    .withIndex('by_user_organization_version', (q) =>
      q
        .eq('userId', userId)
        .eq('organizationId', organizationId)
        .eq('policyVersion', ORGANIZATION_PROGRESS_CONSENT_VERSION),
    )
    .take(2);
}

export function getUnambiguousCurrentConsent(
  rows: readonly Doc<'organizationProgressConsents'>[],
): Doc<'organizationProgressConsents'> | null {
  if (rows.length > 1) throw new ConvexError('Ambiguous organization progress consent state');
  return rows[0] ?? null;
}

export async function getPrivacyState(ctx: DbCtx, userId: Id<'users'>) {
  const rows = await ctx.db
    .query('organizationProgressPrivacyState')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(2);
  if (rows.length > 1) throw new ConvexError('Ambiguous organization progress privacy state');
  return rows[0] ?? null;
}

export function isConsentEffective(
  consent: Doc<'organizationProgressConsents'>,
  privacyState: Doc<'organizationProgressPrivacyState'> | null,
) {
  return consent.status === 'granted' && consent.grantedAt > (privacyState?.revokedAllAt ?? 0);
}

/**
 * Non-throwing per-student consent check for multi-student readers. Mirrors
 * the consent portion of `organizationProgress.requireProgressReadAccess`:
 * exactly one current-version row, effective (granted and newer than any
 * revoke-all marker), and covering every required scope.
 */
export async function hasEffectiveOrganizationProgressConsent(
  ctx: DbCtx,
  userId: Id<'users'>,
  organizationId: Id<'organizations'>,
  requiredScopes: readonly OrganizationProgressScope[],
): Promise<boolean> {
  const [rows, privacyState] = await Promise.all([
    listCurrentConsentRows(ctx, userId, organizationId),
    getPrivacyState(ctx, userId),
  ]);
  const consent = getUnambiguousCurrentConsent(rows);
  if (!consent || !isConsentEffective(consent, privacyState)) return false;
  const consentedScopes = new Set(normalizeOrganizationProgressScopes(consent.scopes));
  return requiredScopes.every((scope) => consentedScopes.has(scope));
}
