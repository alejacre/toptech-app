import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation, query } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { getOrganizationOwnerId, isOrganizationActive, requireOrganizationRole } from './lib/organizationAuth';
import { B2B_READER_ROLES } from './lib/organizationRules';
import {
  membershipStatusValidator,
  organizationRoleValidator,
  type MembershipStatus,
  type OrganizationRole,
} from './lib/organizationValidators';
import { normalizeEmail } from './lib/utils';
import { validateEmail } from './lib/emailValidation';
import {
  extendPendingCohortEnrollments,
  isOrganizationInvitationExpired,
  ORGANIZATION_INVITATION_EMAIL_CLAIM_TIMEOUT_MS,
  ORGANIZATION_INVITATION_TTL_MS,
  resolveInvitedAccount,
} from './lib/organizationInvitations';

async function requireMutableMembership(
  ctx: Parameters<typeof requireOrganizationRole>[0],
  membershipId: Parameters<typeof ctx.db.get<'organizationMemberships'>>[0],
) {
  const membership = await ctx.db.get(membershipId);
  if (!membership) throw new ConvexError('Organization membership not found');
  const access = await requireOrganizationRole(ctx, membership.organizationId, ['org_admin']);
  if (getOrganizationOwnerId(access.organization) === membership.userId) {
    throw new ConvexError('Transfer organization ownership before changing the owner membership');
  }
  return { membership, access };
}

async function assertAnotherActiveAdmin(
  ctx: Parameters<typeof requireOrganizationRole>[0],
  organizationId: Parameters<typeof ctx.db.get<'organizations'>>[0],
  excludedMembershipId: Parameters<typeof ctx.db.get<'organizationMemberships'>>[0],
) {
  const active = await ctx.db
    .query('organizationMemberships')
    .withIndex('by_organization_status', (q) => q.eq('organizationId', organizationId).eq('status', 'active'))
    .collect();
  if (!active.some((row) => row._id !== excludedMembershipId && row.role === 'org_admin')) {
    throw new ConvexError('Organization must retain at least one active org_admin');
  }
}

export const invite = mutation({
  args: {
    organizationId: v.id('organizations'),
    email: v.string(),
    role: organizationRoleValidator,
  },
  handler: async (ctx, { organizationId, email: rawEmail, role }) => {
    const { userId, organization } = await requireOrganizationRole(ctx, organizationId, ['org_admin']);
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');
    const email = normalizeEmail(rawEmail);
    if (!validateEmail(email).ok) throw new ConvexError('Invalid invitation email');

    const existing = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_organization_email', (q) => q.eq('organizationId', organizationId).eq('email', email))
      .first();
    const now = Date.now();
    if (existing) {
      const renewable =
        existing.status === 'revoked' ||
        (existing.status === 'invited' && isOrganizationInvitationExpired(existing, now));
      if (!renewable) {
        throw new ConvexError('An organization membership already exists for this email');
      }
    }

    const linkedUserId = await resolveInvitedAccount(ctx, {
      organizationId,
      email,
      invitationMembershipId: existing?._id,
    });
    const expiresAt = now + ORGANIZATION_INVITATION_TTL_MS;
    if (existing) {
      const attempt = (existing.invitationEmailAttempt ?? 0) + 1;
      await ctx.db.patch(existing._id, {
        userId: linkedUserId,
        role,
        status: 'invited',
        invitedBy: userId,
        invitedAt: now,
        expiresAt,
        acceptedAt: undefined,
        invitationEmailStatus: 'pending',
        invitationEmailAttempt: attempt,
        invitationEmailClaimedAt: undefined,
        invitationEmailLastAttemptAt: undefined,
        invitationEmailSentAt: undefined,
        invitationEmailProviderId: undefined,
        updatedAt: now,
      });
      // Renewing an expired student invitation keeps its cohort invitations
      // acceptable; a revoked membership does not revive old enrollments.
      if (role === 'student' && existing.status === 'invited') {
        await extendPendingCohortEnrollments(ctx, { organizationId, email, expiresAt, now });
      }
      await ctx.scheduler.runAfter(0, internal.organizationInvitationEmails.sendInvitation, {
        membershipId: existing._id,
        invitedAt: now,
        attempt,
      });
      return existing._id;
    }

    const membershipId = await ctx.db.insert('organizationMemberships', {
      organizationId,
      email,
      userId: linkedUserId,
      role,
      status: 'invited',
      invitedBy: userId,
      invitedAt: now,
      expiresAt,
      invitationEmailStatus: 'pending',
      invitationEmailAttempt: 1,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.organizationInvitationEmails.sendInvitation, {
      membershipId,
      invitedAt: now,
      attempt: 1,
    });
    return membershipId;
  },
});

export const resendInvitationEmail = mutation({
  args: { membershipId: v.id('organizationMemberships') },
  handler: async (ctx, { membershipId }) => {
    const { membership, access } = await requireMutableMembership(ctx, membershipId);
    if (!isOrganizationActive(access.organization)) throw new ConvexError('Organization is archived');
    if (membership.status !== 'invited' || isOrganizationInvitationExpired(membership)) {
      throw new ConvexError('Only active invitations can be emailed');
    }
    if (membership.invitationEmailStatus === 'pending') {
      throw new ConvexError('The invitation email is already queued');
    }

    const attempt = (membership.invitationEmailAttempt ?? 0) + 1;
    await ctx.db.patch(membershipId, {
      invitationEmailStatus: 'pending',
      invitationEmailAttempt: attempt,
      invitationEmailClaimedAt: undefined,
      invitationEmailLastAttemptAt: undefined,
      invitationEmailSentAt: undefined,
      invitationEmailProviderId: undefined,
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.organizationInvitationEmails.sendInvitation, {
      membershipId,
      invitedAt: membership.invitedAt,
      attempt,
    });
    return { success: true };
  },
});

export const acceptInvitation = mutation({
  args: { membershipId: v.id('organizationMemberships') },
  handler: async (ctx, { membershipId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const user = await ctx.db.get(userId);
    const membership = await ctx.db.get(membershipId);
    if (!user?.email || !membership || membership.status !== 'invited') {
      throw new ConvexError('Invitation not found');
    }
    if (isOrganizationInvitationExpired(membership)) throw new ConvexError('Invitation expired');
    const organization = await ctx.db.get(membership.organizationId);
    if (!organization || !isOrganizationActive(organization)) {
      throw new ConvexError('Organization is archived');
    }
    // An invitation already linked to this account was matched server-side; any
    // other needs the exact invited address, because +tags are separate inboxes
    // on some providers.
    if (membership.userId !== userId && normalizeEmail(user.email) !== normalizeEmail(membership.email)) {
      throw new ConvexError('Invitation email does not match');
    }
    if (membership.userId && membership.userId !== userId)
      throw new ConvexError('Invitation belongs to another account');

    const now = Date.now();
    await ctx.db.patch(membershipId, {
      userId,
      status: 'active',
      acceptedAt: now,
      updatedAt: now,
    });

    if (membership.role === 'student') {
      const pendingEnrollments = await ctx.db
        .query('cohortEnrollments')
        .withIndex('by_organization_email', (q) =>
          q.eq('organizationId', membership.organizationId).eq('email', membership.email),
        )
        .collect();
      for (const enrollment of pendingEnrollments) {
        const cohort = await ctx.db.get(enrollment.cohortId);
        if (
          enrollment.status === 'invited' &&
          !isOrganizationInvitationExpired(enrollment, now) &&
          cohort?.organizationId === membership.organizationId &&
          cohort.status !== 'archived'
        ) {
          await ctx.db.patch(enrollment._id, {
            userId,
            status: 'active',
            enrolledAt: now,
            updatedAt: now,
          });
        }
      }
    }

    return { success: true };
  },
});

export const claimInvitationEmailDelivery = internalMutation({
  args: {
    membershipId: v.id('organizationMemberships'),
    invitedAt: v.number(),
    attempt: v.number(),
  },
  handler: async (ctx, { membershipId, invitedAt, attempt }) => {
    const membership = await ctx.db.get(membershipId);
    const now = Date.now();
    const hasActiveClaim =
      membership?.invitationEmailClaimedAt !== undefined &&
      membership.invitationEmailClaimedAt + ORGANIZATION_INVITATION_EMAIL_CLAIM_TIMEOUT_MS > now;
    if (
      !membership ||
      membership.status !== 'invited' ||
      membership.invitedAt !== invitedAt ||
      membership.invitationEmailAttempt !== attempt ||
      membership.invitationEmailStatus !== 'pending' ||
      hasActiveClaim ||
      isOrganizationInvitationExpired(membership, now)
    ) {
      return null;
    }

    const organization = await ctx.db.get(membership.organizationId);
    if (!organization || !isOrganizationActive(organization)) return null;

    await ctx.db.patch(membershipId, {
      invitationEmailClaimedAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(
      ORGANIZATION_INVITATION_EMAIL_CLAIM_TIMEOUT_MS,
      internal.organizationInvitationEmails.sendInvitation,
      { membershipId, invitedAt, attempt },
    );
    return {
      claimToken: now,
      email: membership.email,
      role: membership.role,
      organizationName: organization.name,
      expiresAt: membership.expiresAt ?? membership.invitedAt + ORGANIZATION_INVITATION_TTL_MS,
    };
  },
});

export const recordInvitationEmailDelivery = internalMutation({
  args: {
    membershipId: v.id('organizationMemberships'),
    invitedAt: v.number(),
    attempt: v.number(),
    claimToken: v.number(),
    status: v.union(v.literal('sent'), v.literal('failed')),
    providerId: v.optional(v.string()),
  },
  handler: async (ctx, { membershipId, invitedAt, attempt, claimToken, status, providerId }) => {
    const membership = await ctx.db.get(membershipId);
    if (
      !membership ||
      membership.status !== 'invited' ||
      membership.invitedAt !== invitedAt ||
      membership.invitationEmailAttempt !== attempt ||
      membership.invitationEmailStatus !== 'pending' ||
      membership.invitationEmailClaimedAt !== claimToken
    ) {
      return { recorded: false };
    }

    const now = Date.now();
    await ctx.db.patch(membershipId, {
      invitationEmailStatus: status,
      invitationEmailLastAttemptAt: now,
      invitationEmailSentAt: status === 'sent' ? now : undefined,
      invitationEmailProviderId: status === 'sent' ? providerId : undefined,
      invitationEmailClaimedAt: undefined,
      updatedAt: now,
    });
    return { recorded: true };
  },
});

export const listForOrganization = query({
  args: { organizationId: v.id('organizations') },
  handler: async (ctx, { organizationId }) => {
    await requireOrganizationRole(ctx, organizationId, B2B_READER_ROLES);
    const memberships = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_organization', (q) => q.eq('organizationId', organizationId))
      .collect();
    // Project to the fields the workspace UI renders. Delivery bookkeeping
    // (attempt counters, claim/sent timestamps, provider ids) and inviter
    // identity stay server-side.
    return memberships.map((membership) => ({
      _id: membership._id,
      email: membership.email,
      userId: membership.userId,
      role: membership.role,
      status: membership.status,
      invitedAt: membership.invitedAt,
      expiresAt: membership.expiresAt,
      invitationEmailStatus: membership.invitationEmailStatus,
    }));
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const memberships = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    return memberships.filter((membership) => membership.status === 'active');
  },
});

export const listPendingInvitations = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user?.email) return [];
    const email = normalizeEmail(user.email);

    const byEmail = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_email_status', (q) => q.eq('email', email).eq('status', 'invited'))
      .collect();
    const byUser = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    const invitations = [
      ...new Map(
        [...byEmail, ...byUser.filter((membership) => membership.status === 'invited')].map((membership) => [
          membership._id,
          membership,
        ]),
      ).values(),
    ];
    const activeInvitations = invitations.filter((membership) => !isOrganizationInvitationExpired(membership));
    return Promise.all(
      activeInvitations.map(async (membership) => ({
        membership,
        organization: await ctx.db.get(membership.organizationId),
      })),
    ).then((rows) => rows.filter((row) => row.organization !== null));
  },
});

export const updateRole = mutation({
  args: {
    membershipId: v.id('organizationMemberships'),
    role: organizationRoleValidator,
  },
  handler: async (ctx, { membershipId, role }) => {
    const { membership, access } = await requireMutableMembership(ctx, membershipId);
    if (!isOrganizationActive(access.organization)) throw new ConvexError('Organization is archived');
    if (membership.role === 'org_admin' && role !== 'org_admin' && membership.status === 'active') {
      await assertAnotherActiveAdmin(ctx, membership.organizationId, membershipId);
    }
    await ctx.db.patch(membershipId, { role: role as OrganizationRole, updatedAt: Date.now() });
    return { success: true };
  },
});

export const updateStatus = mutation({
  args: {
    membershipId: v.id('organizationMemberships'),
    status: membershipStatusValidator,
  },
  handler: async (ctx, { membershipId, status }) => {
    const { membership, access } = await requireMutableMembership(ctx, membershipId);
    // An archived tenant is frozen; revoking access stays possible.
    if (!isOrganizationActive(access.organization) && status !== 'revoked') {
      throw new ConvexError('Organization is archived');
    }
    if (status === 'invited') throw new ConvexError('Use invite to create a new invitation');
    if (membership.status === 'invited' && status !== 'revoked') {
      throw new ConvexError('The invited user must accept this membership');
    }
    if (membership.status === 'revoked') {
      throw new ConvexError('Use invite to restore a revoked membership');
    }
    if (status === 'active' && !membership.userId) {
      throw new ConvexError('Membership is not linked to an account');
    }
    if (membership.role === 'org_admin' && membership.status === 'active' && status !== 'active') {
      await assertAnotherActiveAdmin(ctx, membership.organizationId, membershipId);
    }
    await ctx.db.patch(membershipId, {
      status: status as MembershipStatus,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});
