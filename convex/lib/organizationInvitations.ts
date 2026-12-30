import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { ConvexError } from 'convex/values';
import { findUserByEmail, hasExactEmail } from './userLookup';

export const ORGANIZATION_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ORGANIZATION_INVITATION_EMAIL_CLAIM_TIMEOUT_MS = 5 * 60 * 1000;

/** When an invitation expires; rows without `expiresAt` last the TTL from `invitedAt`. */
export function invitationExpiresAt(invitation: { expiresAt?: number; invitedAt: number }): number {
  return invitation.expiresAt ?? invitation.invitedAt + ORGANIZATION_INVITATION_TTL_MS;
}

export function isOrganizationInvitationExpired(
  invitation: { invitedAt: number; expiresAt?: number },
  now = Date.now(),
): boolean {
  return invitationExpiresAt(invitation) <= now;
}

// One enrollment per cohort; far above any real cohort count per student.
const PENDING_ENROLLMENTS_RENEWAL_LIMIT = 500;

/**
 * Give an organization's pending (`invited`) cohort enrollments for `email`
 * the renewed membership invitation's expiry, so accepting the renewed
 * invitation still activates them.
 */
export async function extendPendingCohortEnrollments(
  ctx: Pick<MutationCtx, 'db'>,
  args: { organizationId: Id<'organizations'>; email: string; expiresAt: number; now: number },
): Promise<void> {
  const enrollments = await ctx.db
    .query('cohortEnrollments')
    .withIndex('by_organization_email', (q) => q.eq('organizationId', args.organizationId).eq('email', args.email))
    .take(PENDING_ENROLLMENTS_RENEWAL_LIMIT);
  for (const enrollment of enrollments) {
    if (enrollment.status !== 'invited') continue;
    await ctx.db.patch(enrollment._id, { expiresAt: args.expiresAt, updatedAt: args.now });
  }
}

/**
 * The account an organization or cohort invitation for `email` pre-links to,
 * shared by both invite paths. Refuses an account that already holds another
 * membership in the organization, and an address that only reaches an
 * account through its canonical (+tag-free) form: such an invitation could
 * never be accepted, because acceptance needs the exact invited address.
 */
export async function resolveInvitedAccount(
  ctx: Pick<MutationCtx, 'db'>,
  args: {
    organizationId: Id<'organizations'>;
    email: string;
    invitationMembershipId?: Id<'organizationMemberships'>;
  },
): Promise<Id<'users'> | undefined> {
  const account = await findUserByEmail(ctx, args.email);
  if (!account) return undefined;
  const linkedMemberships = await ctx.db
    .query('organizationMemberships')
    .withIndex('by_organization_user', (q) => q.eq('organizationId', args.organizationId).eq('userId', account._id))
    .take(2);
  if (linkedMemberships.some((membership) => membership._id !== args.invitationMembershipId)) {
    throw new ConvexError('This account already has an organization membership');
  }
  if (!hasExactEmail(account, args.email)) {
    throw new ConvexError("This address is an alias of an existing account; invite the account's own email");
  }
  return account._id;
}
