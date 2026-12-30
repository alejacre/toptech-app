import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { mutation, query } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { isOrganizationActive, requireCohortAccess, requireOrganizationRole } from './lib/organizationAuth';
import { enrollmentStatusValidator, type EnrollmentStatus } from './lib/organizationValidators';
import { normalizeEmail } from './lib/utils';
import { ENROLLMENT_STATUS_TRANSITIONS } from './lib/organizationRules';
import { validateEmail } from './lib/emailValidation';
import {
  extendPendingCohortEnrollments,
  isOrganizationInvitationExpired,
  ORGANIZATION_INVITATION_TTL_MS,
  resolveInvitedAccount,
} from './lib/organizationInvitations';

export const inviteStudent = mutation({
  args: { cohortId: v.id('cohorts'), email: v.string() },
  handler: async (ctx, { cohortId, email: rawEmail }) => {
    const cohort = await ctx.db.get(cohortId);
    if (!cohort) throw new ConvexError('Cohort not found');
    const { userId, organization } = await requireOrganizationRole(ctx, cohort.organizationId, ['org_admin']);
    if (!isOrganizationActive(organization) || cohort.status === 'archived') {
      throw new ConvexError('Cannot enroll students in an archived tenant or cohort');
    }

    const email = normalizeEmail(rawEmail);
    if (!validateEmail(email).ok) throw new ConvexError('Invalid student email');
    const duplicate = await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_cohort_email', (q) => q.eq('cohortId', cohortId).eq('email', email))
      .first();
    const duplicateIsExpired =
      duplicate?.status === 'invited' && isOrganizationInvitationExpired(duplicate, Date.now());
    if (duplicate && duplicate.status !== 'removed' && !duplicateIsExpired) {
      throw new ConvexError('Student already has an enrollment in this cohort');
    }

    let membership = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_organization_email', (q) => q.eq('organizationId', cohort.organizationId).eq('email', email))
      .first();
    if (membership && membership.role !== 'student') {
      throw new ConvexError('Only student organization members can be enrolled');
    }
    if (membership && ['suspended', 'revoked'].includes(membership.status)) {
      throw new ConvexError('Student organization membership is not eligible');
    }

    const linkedUserId = await resolveInvitedAccount(ctx, {
      organizationId: cohort.organizationId,
      email,
      invitationMembershipId: membership?._id,
    });
    const now = Date.now();
    let invitationEmailAttempt: number | undefined;
    if (!membership) {
      const membershipId = await ctx.db.insert('organizationMemberships', {
        organizationId: cohort.organizationId,
        email,
        userId: linkedUserId,
        role: 'student',
        status: 'invited',
        invitedBy: userId,
        invitedAt: now,
        expiresAt: now + ORGANIZATION_INVITATION_TTL_MS,
        invitationEmailStatus: 'pending',
        invitationEmailAttempt: 1,
        updatedAt: now,
      });
      membership = await ctx.db.get(membershipId);
      invitationEmailAttempt = 1;
    } else if (membership.status === 'invited' && isOrganizationInvitationExpired(membership, now)) {
      await ctx.db.patch(membership._id, {
        userId: linkedUserId,
        invitedBy: userId,
        invitedAt: now,
        expiresAt: now + ORGANIZATION_INVITATION_TTL_MS,
        invitationEmailStatus: 'pending',
        invitationEmailAttempt: (membership.invitationEmailAttempt ?? 0) + 1,
        invitationEmailClaimedAt: undefined,
        invitationEmailLastAttemptAt: undefined,
        invitationEmailSentAt: undefined,
        invitationEmailProviderId: undefined,
        updatedAt: now,
      });
      invitationEmailAttempt = (membership.invitationEmailAttempt ?? 0) + 1;
      await extendPendingCohortEnrollments(ctx, {
        organizationId: cohort.organizationId,
        email,
        expiresAt: now + ORGANIZATION_INVITATION_TTL_MS,
        now,
      });
      membership = await ctx.db.get(membership._id);
    }
    if (!membership) throw new ConvexError('Failed to create student membership');

    const active = membership.status === 'active' && membership.userId !== undefined;
    const values = {
      organizationId: cohort.organizationId,
      cohortId,
      email,
      userId: membership.userId,
      status: active ? ('active' as const) : ('invited' as const),
      invitedBy: userId,
      invitedAt: now,
      expiresAt: active ? undefined : (membership.expiresAt ?? membership.invitedAt + ORGANIZATION_INVITATION_TTL_MS),
      enrolledAt: active ? now : undefined,
      updatedAt: now,
    };
    let enrollmentId;
    if (duplicate) {
      await ctx.db.patch(duplicate._id, values);
      enrollmentId = duplicate._id;
    } else {
      enrollmentId = await ctx.db.insert('cohortEnrollments', values);
    }
    if (invitationEmailAttempt !== undefined) {
      await ctx.scheduler.runAfter(0, internal.organizationInvitationEmails.sendInvitation, {
        membershipId: membership._id,
        invitedAt: now,
        attempt: invitationEmailAttempt,
      });
    }
    return enrollmentId;
  },
});

export const listForCohort = query({
  args: { cohortId: v.id('cohorts') },
  handler: async (ctx, { cohortId }) => {
    const { userId, cohort, membership } = await requireCohortAccess(ctx, cohortId);
    if (membership.role === 'student') {
      const own = await ctx.db
        .query('cohortEnrollments')
        .withIndex('by_cohort_user', (q) => q.eq('cohortId', cohortId).eq('userId', userId))
        .first();
      return own ? [own] : [];
    }
    if (cohort.organizationId !== membership.organizationId) {
      throw new ConvexError('Invalid cross-tenant cohort');
    }
    return ctx.db
      .query('cohortEnrollments')
      .withIndex('by_cohort', (q) => q.eq('cohortId', cohortId))
      .collect();
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const enrollments = await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    const visible = [];
    for (const enrollment of enrollments) {
      if (!['active', 'completed'].includes(enrollment.status)) continue;
      const cohort = await ctx.db.get(enrollment.cohortId);
      if (!cohort || cohort.organizationId !== enrollment.organizationId) continue;
      const access = await ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_user', (q) =>
          q.eq('organizationId', enrollment.organizationId).eq('userId', userId),
        )
        .collect();
      if (access.some((membership) => membership.status === 'active' && membership.role === 'student')) {
        visible.push(enrollment);
      }
    }
    return visible;
  },
});

export const updateStatus = mutation({
  args: {
    enrollmentId: v.id('cohortEnrollments'),
    status: enrollmentStatusValidator,
  },
  handler: async (ctx, { enrollmentId, status }) => {
    const enrollment = await ctx.db.get(enrollmentId);
    if (!enrollment) throw new ConvexError('Enrollment not found');
    const { organization } = await requireOrganizationRole(ctx, enrollment.organizationId, ['org_admin']);
    // An archived tenant is frozen; removing an enrollment stays possible.
    if (!isOrganizationActive(organization) && status !== 'removed') {
      throw new ConvexError('Organization is archived');
    }
    const cohort = await ctx.db.get(enrollment.cohortId);
    if (!cohort || cohort.organizationId !== enrollment.organizationId) {
      throw new ConvexError('Invalid cross-tenant enrollment');
    }
    if (status === 'invited') throw new ConvexError('Use inviteStudent to create an invitation');
    if (status !== enrollment.status && !ENROLLMENT_STATUS_TRANSITIONS[enrollment.status].includes(status)) {
      throw new ConvexError(`Invalid enrollment transition: ${enrollment.status} to ${status}`);
    }
    if (status === 'active' && !enrollment.userId) {
      throw new ConvexError('Student must accept the organization invitation first');
    }
    if (status === 'active' && enrollment.userId) {
      const membership = await ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_user', (q) =>
          q.eq('organizationId', enrollment.organizationId).eq('userId', enrollment.userId),
        )
        .first();
      if (!membership || membership.status !== 'active' || membership.role !== 'student') {
        throw new ConvexError('Student must have an active organization membership');
      }
    }
    await ctx.db.patch(enrollmentId, {
      status: status as EnrollmentStatus,
      enrolledAt: status === 'active' ? (enrollment.enrolledAt ?? Date.now()) : enrollment.enrolledAt,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});

export const withdraw = mutation({
  args: { enrollmentId: v.id('cohortEnrollments') },
  handler: async (ctx, { enrollmentId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const enrollment = await ctx.db.get(enrollmentId);
    if (!enrollment || enrollment.userId !== userId) throw new ConvexError('Enrollment not found');
    if (!['active', 'completed'].includes(enrollment.status)) {
      throw new ConvexError('Enrollment cannot be withdrawn');
    }
    await ctx.db.patch(enrollmentId, { status: 'withdrawn', updatedAt: Date.now() });
    return { success: true };
  },
});
