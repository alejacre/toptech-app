// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import {
  ORGANIZATION_INVITATION_EMAIL_CLAIM_TIMEOUT_MS,
  ORGANIZATION_INVITATION_TTL_MS,
} from '../../../convex/lib/organizationInvitations';
import type { Id } from '../../../convex/_generated/dataModel';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';
import { seedOrganization } from './b2b-test-helpers';
import { expectPresent } from '../../helpers/assertions';

async function seedUser(t: ConvexTestHarness, email: string, name = email): Promise<Id<'users'>> {
  return t.run((ctx) => ctx.db.insert('users', { email, name, createdAt: Date.now() }));
}

async function createOrganization(
  t: ConvexTestHarness,
  ownerId: Id<'users'>,
  suffix: string,
): Promise<Id<'organizations'>> {
  return seedOrganization(t, ownerId, {
    name: `Organization ${suffix}`,
    slug: `organization-${suffix}`,
  });
}

async function inviteAndAccept(
  t: ConvexTestHarness,
  ownerId: Id<'users'>,
  organizationId: Id<'organizations'>,
  invitedId: Id<'users'>,
  email: string,
  role: 'org_admin' | 'coordinator' | 'student',
) {
  const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
    organizationId,
    email,
    role,
  });
  await asUser(t, invitedId).mutation(api.organizationMemberships.acceptInvitation, { membershipId });
  return membershipId;
}

describe('B2B tenant foundation', () => {
  it('creates an organization with an explicit owner and active org_admin membership', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.alpha@gmail.com');

    const organizationId = await seedOrganization(t, ownerId, {
      name: 'Alpha Academy',
      slug: 'alpha-academy',
    });

    const stored = await t.run(async (ctx) => ({
      organization: await ctx.db.get(organizationId),
      membership: await ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', ownerId))
        .first(),
    }));
    expect(stored.organization).toMatchObject({
      name: 'Alpha Academy',
      ownerUserId: ownerId,
      createdBy: ownerId,
      status: 'active',
    });
    expect(stored.membership).toMatchObject({
      userId: ownerId,
      role: 'org_admin',
      status: 'active',
      email: 'owner.alpha@gmail.com',
    });
  });

  it('prevents cross-tenant reads and writes even for an org_admin elsewhere', async () => {
    const t = makeConvexTest();
    const ownerA = await seedUser(t, 'owner.a@gmail.com');
    const ownerB = await seedUser(t, 'owner.b@gmail.com');
    const organizationA = await createOrganization(t, ownerA, 'alpha');
    const organizationB = await createOrganization(t, ownerB, 'bravo');

    await expect(asUser(t, ownerA).query(api.organizations.getById, { organizationId: organizationB })).rejects.toThrow(
      /Not authorized/,
    );
    await expect(
      asUser(t, ownerA).mutation(api.cohorts.create, {
        organizationId: organizationB,
        name: 'Foreign cohort',
      }),
    ).rejects.toThrow(/Not authorized/);
    await expect(
      asUser(t, ownerA).mutation(api.organizationMemberships.invite, {
        organizationId: organizationB,
        email: 'foreign.student@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/Not authorized/);

    const mine = await asUser(t, ownerA).query(api.organizations.listMine, {});
    expect(mine.map((row) => row.organization?._id)).toEqual([organizationA]);
  });

  it('queues one claimed email attempt and restricts delivery retries to organization administrators', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      const ownerId = await seedUser(t, 'owner.email-delivery@gmail.com');
      const attackerId = await seedUser(t, 'attacker.email-delivery@gmail.com');
      const organizationId = await createOrganization(t, ownerId, 'email-delivery');

      const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.email-delivery@gmail.com',
        role: 'student',
      });

      const queued = await t.run(async (ctx) => ({
        membership: await ctx.db.get(membershipId),
        scheduled: await ctx.db.system.query('_scheduled_functions').collect(),
      }));
      expect(queued.membership).toMatchObject({
        invitationEmailStatus: 'pending',
        invitationEmailAttempt: 1,
      });
      expect(queued.scheduled).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'organizationInvitationEmails:sendInvitation',
            state: { kind: 'pending' },
          }),
        ]),
      );

      const claimed = await t.mutation(internal.organizationMemberships.claimInvitationEmailDelivery, {
        membershipId,
        invitedAt: queued.membership!.invitedAt,
        attempt: 1,
      });
      expect(claimed).toMatchObject({
        email: 'student.email-delivery@gmail.com',
        organizationName: 'Organization email-delivery',
        role: 'student',
      });
      await expect(
        t.mutation(internal.organizationMemberships.claimInvitationEmailDelivery, {
          membershipId,
          invitedAt: queued.membership!.invitedAt,
          attempt: 1,
        }),
      ).resolves.toBeNull();

      vi.setSystemTime(Date.now() + ORGANIZATION_INVITATION_EMAIL_CLAIM_TIMEOUT_MS + 1);
      const reclaimed = await t.mutation(internal.organizationMemberships.claimInvitationEmailDelivery, {
        membershipId,
        invitedAt: queued.membership!.invitedAt,
        attempt: 1,
      });
      expect(reclaimed?.claimToken).not.toBe(claimed?.claimToken);

      await expect(
        t.mutation(internal.organizationMemberships.recordInvitationEmailDelivery, {
          membershipId,
          invitedAt: queued.membership!.invitedAt,
          attempt: 1,
          claimToken: claimed!.claimToken,
          status: 'sent',
          providerId: 'stale-provider-id',
        }),
      ).resolves.toEqual({ recorded: false });

      await expect(
        t.mutation(internal.organizationMemberships.recordInvitationEmailDelivery, {
          membershipId,
          invitedAt: queued.membership!.invitedAt,
          attempt: 1,
          claimToken: reclaimed!.claimToken,
          status: 'failed',
        }),
      ).resolves.toEqual({ recorded: true });
      await expect(
        t.mutation(internal.organizationMemberships.recordInvitationEmailDelivery, {
          membershipId,
          invitedAt: queued.membership!.invitedAt,
          attempt: 1,
          claimToken: reclaimed!.claimToken,
          status: 'sent',
          providerId: 'duplicate-provider-id',
        }),
      ).resolves.toEqual({ recorded: false });

      await expect(
        asUser(t, attackerId).mutation(api.organizationMemberships.resendInvitationEmail, { membershipId }),
      ).rejects.toThrow(/Not authorized/);
      await expect(
        asUser(t, ownerId).mutation(api.organizationMemberships.resendInvitationEmail, { membershipId }),
      ).resolves.toEqual({ success: true });

      const retried = await t.run((ctx) => ctx.db.get(membershipId));
      expect(retried).toMatchObject({
        invitationEmailStatus: 'pending',
        invitationEmailAttempt: 2,
      });
      expect(retried?.invitationEmailClaimedAt).toBeUndefined();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('requires explicit acceptance by the account with the invited email', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.invites@gmail.com');
    const studentId = await seedUser(t, 'student.invited@gmail.com');
    const attackerId = await seedUser(t, 'other.person@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'invites');

    const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: ' Student.Invited@gmail.com ',
      role: 'student',
    });

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
        membershipId,
        status: 'active',
      }),
    ).rejects.toThrow(/must accept/);
    await expect(
      asUser(t, attackerId).mutation(api.organizationMemberships.acceptInvitation, { membershipId }),
    ).rejects.toThrow(/does not match/);

    const attackerInvites = await asUser(t, attackerId).query(api.organizationMemberships.listPendingInvitations, {});
    expect(attackerInvites).toEqual([]);
    const studentInvites = await asUser(t, studentId).query(api.organizationMemberships.listPendingInvitations, {});
    expect(studentInvites).toHaveLength(1);
    expect(studentInvites[0].membership._id).toBe(membershipId);

    await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, { membershipId });
    const membership = await t.run((ctx) => ctx.db.get(membershipId));
    expect(membership).toMatchObject({ userId: studentId, status: 'active', role: 'student' });
  });

  it('an unlinked invitation is accepted only by the exact address, not a +tag variant', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.plus@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'plus');
    const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'ana@uni.example',
      role: 'student',
    });
    const variantId = await seedUser(t, 'ana+other@uni.example');
    await expect(
      asUser(t, variantId).mutation(api.organizationMemberships.acceptInvitation, { membershipId }),
    ).rejects.toThrow(/does not match/);

    const anaId = await seedUser(t, 'Ana@Uni.example');
    await asUser(t, anaId).mutation(api.organizationMemberships.acceptInvitation, { membershipId });
    expect(await t.run((ctx) => ctx.db.get(membershipId))).toMatchObject({ userId: anaId, status: 'active' });
  });

  it('expires invitations and allows an administrator to renew them', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.expiry@gmail.com');
    const studentId = await seedUser(t, 'student.expiry@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'expiry');
    const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'student.expiry@gmail.com',
      role: 'student',
    });
    await t.run((ctx) => ctx.db.patch(membershipId, { expiresAt: Date.now() - 1 }));

    await expect(
      asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, { membershipId }),
    ).rejects.toThrow(/expired/);
    await expect(asUser(t, studentId).query(api.organizationMemberships.listPendingInvitations, {})).resolves.toEqual(
      [],
    );

    const renewedId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'student.expiry@gmail.com',
      role: 'student',
    });
    expect(renewedId).toBe(membershipId);
    const renewed = await t.run((ctx) => ctx.db.get(membershipId));
    expect(renewed?.expiresAt).toBeGreaterThan(Date.now());
    await expect(
      asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, { membershipId }),
    ).resolves.toEqual({ success: true });
  });

  it('links a mixed-case legacy account without broadening the invited address', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.lookup@gmail.com');
    const legacyId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'Legacy.Student@Example.com',
        normalizedEmail: 'legacy.student@example.com',
      }),
    );
    const organizationId = await createOrganization(t, ownerId, 'lookup');

    const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'legacy.student@example.com',
      role: 'student',
    });
    const membership = await t.run((ctx) => ctx.db.get(membershipId));
    expect(membership?.userId).toBe(legacyId);
  });

  it('refuses a +tag alias invitation of an existing account', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.alias@gmail.com');
    await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'student.alias@gmail.com',
        normalizedEmail: 'student.alias@gmail.com',
      }),
    );
    const organizationId = await createOrganization(t, ownerId, 'canonical-alias');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name: 'Alias cohort' });

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.alias+cohort@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/alias of an existing account/);
    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId,
        email: 'student.alias+other@gmail.com',
      }),
    ).rejects.toThrow(/alias of an existing account/);

    const state = await t.run(async (ctx) => ({
      memberships: await ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization', (q) => q.eq('organizationId', organizationId))
        .collect(),
      enrollments: await ctx.db.query('cohortEnrollments').collect(),
    }));
    expect(state.memberships).toHaveLength(1);
    expect(state.enrollments).toEqual([]);
  });

  it('never degrades active owners or suspended members through reinvitation', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.reinvite@gmail.com');
    const studentId = await seedUser(t, 'student.reinvite@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'reinvite-protection');

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'owner.reinvite@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/already exists/);

    const membershipId = await inviteAndAccept(
      t,
      ownerId,
      organizationId,
      studentId,
      'student.reinvite@gmail.com',
      'student',
    );
    await asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
      membershipId,
      status: 'suspended',
    });
    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.reinvite@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/already exists/);
    await expect(t.run((ctx) => ctx.db.get(membershipId))).resolves.toMatchObject({ status: 'suspended' });
  });

  it('hides invited and suspended memberships from account organization reads', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.hidden-membership@gmail.com');
    const studentId = await seedUser(t, 'student.hidden-membership@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'hidden-membership');
    const membershipId = await inviteAndAccept(
      t,
      ownerId,
      organizationId,
      studentId,
      'student.hidden-membership@gmail.com',
      'student',
    );

    await asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
      membershipId,
      status: 'suspended',
    });
    await expect(asUser(t, studentId).query(api.organizationMemberships.listMine, {})).resolves.toEqual([]);
    await expect(asUser(t, studentId).query(api.organizations.listMine, {})).resolves.toEqual([]);
  });

  it('rejects duplicate memberships linked to one account through email aliases', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.duplicate-account@gmail.com');
    const studentId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'duplicate.account@gmail.com',
        normalizedEmail: 'duplicate.account@gmail.com',
      }),
    );
    const organizationId = await createOrganization(t, ownerId, 'duplicate-account');
    await inviteAndAccept(t, ownerId, organizationId, studentId, 'duplicate.account@gmail.com', 'student');

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'duplicate.account+second@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/already has an organization membership/);
  });

  it('rejects a cohort invitation for an account that already has a membership under another address', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.cohort-duplicate@gmail.com');
    const memberId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'cohort.duplicate@gmail.com',
        normalizedEmail: 'cohort.duplicate@gmail.com',
      }),
    );
    const organizationId = await createOrganization(t, ownerId, 'cohort-duplicate');
    await inviteAndAccept(t, ownerId, organizationId, memberId, 'cohort.duplicate@gmail.com', 'coordinator');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name: 'Dup cohort' });

    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId,
        email: 'cohort.duplicate+student@gmail.com',
      }),
    ).rejects.toThrow(/already has an organization membership/);
    const memberships = await t.run((ctx) =>
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization', (q) => q.eq('organizationId', organizationId))
        .collect(),
    );
    expect(memberships).toHaveLength(2);
    await expect(asUser(t, ownerId).query(api.cohortEnrollments.listForCohort, { cohortId })).resolves.toEqual([]);
  });

  it('renewing an expired student invitation keeps its cohort invitations acceptable', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      const ownerId = await seedUser(t, 'owner.renew-cohort@gmail.com');
      const studentId = await seedUser(t, 'student.renew-cohort@gmail.com');
      const organizationId = await createOrganization(t, ownerId, 'renew-cohort');
      const cohortIds = await Promise.all(
        ['Cohort A', 'Cohort B'].map((name) =>
          asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name }),
        ),
      );
      const enrollmentIds: Id<'cohortEnrollments'>[] = [];
      for (const cohortId of cohortIds) {
        enrollmentIds.push(
          await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
            cohortId,
            email: 'student.renew-cohort@gmail.com',
          }),
        );
      }
      vi.advanceTimersByTime(ORGANIZATION_INVITATION_TTL_MS + 1);

      // The admin renews the expired membership invitation.
      const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.renew-cohort@gmail.com',
        role: 'student',
      });
      await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, { membershipId });

      const enrollments = await t.run((ctx) => Promise.all(enrollmentIds.map((id) => ctx.db.get(id))));
      expect(enrollments.map((row) => [row?.status, row?.userId])).toEqual([
        ['active', studentId],
        ['active', studentId],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('extends other pending cohort invitations when a cohort re-invite renews the membership', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      const ownerId = await seedUser(t, 'owner.renew-via-cohort@gmail.com');
      const studentId = await seedUser(t, 'student.renew-via-cohort@gmail.com');
      const organizationId = await createOrganization(t, ownerId, 'renew-via-cohort');
      const firstCohortId = await asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name: 'First' });
      const secondCohortId = await asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name: 'Second' });
      const firstEnrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId: firstCohortId,
        email: 'student.renew-via-cohort@gmail.com',
      });
      vi.advanceTimersByTime(ORGANIZATION_INVITATION_TTL_MS + 1);

      await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId: secondCohortId,
        email: 'student.renew-via-cohort@gmail.com',
      });
      const membership = await t.run((ctx) =>
        ctx.db
          .query('organizationMemberships')
          .withIndex('by_organization_email', (q) =>
            q.eq('organizationId', organizationId).eq('email', 'student.renew-via-cohort@gmail.com'),
          )
          .first(),
      );
      await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, {
        membershipId: expectPresent(membership, 'student membership')._id,
      });

      await expect(t.run((ctx) => ctx.db.get(firstEnrollmentId))).resolves.toMatchObject({
        status: 'active',
        userId: studentId,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives coordinators structural reads but no tenant administration writes', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.roles@gmail.com');
    const coordinatorId = await seedUser(t, 'coordinator.roles@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'roles');
    await inviteAndAccept(t, ownerId, organizationId, coordinatorId, 'coordinator.roles@gmail.com', 'coordinator');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Data cohort',
    });

    await expect(
      asUser(t, coordinatorId).query(api.organizationMemberships.listForOrganization, { organizationId }),
    ).resolves.toHaveLength(2);
    await expect(
      asUser(t, coordinatorId).query(api.cohorts.listForOrganization, { organizationId }),
    ).resolves.toHaveLength(1);
    await expect(
      asUser(t, coordinatorId).mutation(api.cohorts.create, { organizationId, name: 'Unauthorized cohort' }),
    ).rejects.toThrow(/Insufficient/);
    await expect(
      asUser(t, coordinatorId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId,
        email: 'new.student@gmail.com',
      }),
    ).rejects.toThrow(/Insufficient/);
  });

  it('rejects representative tenant updates for coordinators, students, foreign admins, and guests', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.matrix@gmail.com');
    const coordinatorId = await seedUser(t, 'coordinator.matrix@gmail.com');
    const studentId = await seedUser(t, 'student.matrix@gmail.com');
    const foreignOwnerId = await seedUser(t, 'foreign.matrix@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'matrix');
    await createOrganization(t, foreignOwnerId, 'matrix-foreign');
    await inviteAndAccept(t, ownerId, organizationId, coordinatorId, 'coordinator.matrix@gmail.com', 'coordinator');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Authorization matrix',
    });
    const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId,
      email: 'student.matrix@gmail.com',
    });
    const studentMembership = expectPresent(
      await t.run((ctx) =>
        ctx.db
          .query('organizationMemberships')
          .withIndex('by_organization_email', (q) =>
            q.eq('organizationId', organizationId).eq('email', 'student.matrix@gmail.com'),
          )
          .first(),
      ),
      'student membership',
    );
    await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, {
      membershipId: studentMembership._id,
    });

    for (const actor of [coordinatorId, studentId, foreignOwnerId, null]) {
      const client = actor ? asUser(t, actor) : t;
      await expect(
        client.mutation(api.organizations.update, { organizationId, name: 'Unauthorized update' }),
      ).rejects.toThrow();
      await expect(
        client.mutation(api.organizationMemberships.updateRole, {
          membershipId: studentMembership._id,
          role: 'coordinator',
        }),
      ).rejects.toThrow();
      await expect(
        client.mutation(api.organizationMemberships.updateStatus, {
          membershipId: studentMembership._id,
          status: 'suspended',
        }),
      ).rejects.toThrow();
      await expect(
        client.mutation(api.cohorts.update, { cohortId, name: 'Unauthorized cohort update' }),
      ).rejects.toThrow();
      await expect(
        client.mutation(api.cohortEnrollments.updateStatus, { enrollmentId, status: 'completed' }),
      ).rejects.toThrow();
    }

    const stored = await t.run(async (ctx) => ({
      organization: await ctx.db.get(organizationId),
      membership: await ctx.db.get(studentMembership._id),
      cohort: await ctx.db.get(cohortId),
      enrollment: await ctx.db.get(enrollmentId),
    }));
    expect(stored.organization?.name).toBe('Organization matrix');
    expect(stored.membership).toMatchObject({ role: 'student', status: 'active' });
    expect(stored.cohort?.name).toBe('Authorization matrix');
    expect(stored.enrollment?.status).toBe('active');
  });

  it('lets an organization administrator update cohort metadata and lifecycle state', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.cohort-update@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'cohort-update');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Initial cohort',
    });

    await asUser(t, ownerId).mutation(api.cohorts.update, {
      cohortId,
      name: 'Updated cohort',
      status: 'active',
      startsAt: 100,
      endsAt: 200,
    });

    const cohort = await t.run((ctx) => ctx.db.get(cohortId));
    expect(cohort).toMatchObject({
      name: 'Updated cohort',
      status: 'active',
      startsAt: 100,
      endsAt: 200,
    });
  });

  it('activates pending cohort enrollments when a student accepts membership', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      const ownerId = await seedUser(t, 'owner.enrollment@gmail.com');
      const studentId = await seedUser(t, 'student.enrollment@gmail.com');
      const organizationId = await createOrganization(t, ownerId, 'enrollment');
      const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
        organizationId,
        name: 'Engineering cohort',
      });

      const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId,
        email: 'student.enrollment@gmail.com',
      });
      const pending = await t.run((ctx) => ctx.db.get(enrollmentId));
      expect(pending).toMatchObject({ status: 'invited', userId: studentId, organizationId });

      const invitation = await t.run((ctx) =>
        ctx.db
          .query('organizationMemberships')
          .withIndex('by_organization_email', (q) =>
            q.eq('organizationId', organizationId).eq('email', 'student.enrollment@gmail.com'),
          )
          .first(),
      );
      expect(invitation).toMatchObject({
        invitationEmailStatus: 'pending',
        invitationEmailAttempt: 1,
      });
      await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, {
        membershipId: invitation!._id,
      });

      const active = await t.run((ctx) => ctx.db.get(enrollmentId));
      expect(active).toMatchObject({ status: 'active', userId: studentId });
      expect(active?.enrolledAt).toEqual(expect.any(Number));
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('limits students to their own cohorts and enrollment rows', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.visibility@gmail.com');
    const firstStudent = await seedUser(t, 'first.student@gmail.com');
    const secondStudent = await seedUser(t, 'second.student@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'visibility');
    const firstCohort = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'First cohort',
    });
    const secondCohort = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Second cohort',
    });

    const firstEnrollment = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId: firstCohort,
      email: 'first.student@gmail.com',
    });
    const secondEnrollment = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId: secondCohort,
      email: 'second.student@gmail.com',
    });
    const memberships = await t.run((ctx) =>
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization', (q) => q.eq('organizationId', organizationId))
        .collect(),
    );
    await asUser(t, firstStudent).mutation(api.organizationMemberships.acceptInvitation, {
      membershipId: memberships.find((row) => row.email === 'first.student@gmail.com')!._id,
    });
    await asUser(t, secondStudent).mutation(api.organizationMemberships.acceptInvitation, {
      membershipId: memberships.find((row) => row.email === 'second.student@gmail.com')!._id,
    });

    const visibleCohorts = await asUser(t, firstStudent).query(api.cohorts.listForOrganization, { organizationId });
    expect(visibleCohorts.map((cohort) => cohort._id)).toEqual([firstCohort]);
    const ownRows = await asUser(t, firstStudent).query(api.cohortEnrollments.listForCohort, {
      cohortId: firstCohort,
    });
    expect(ownRows.map((row) => row._id)).toEqual([firstEnrollment]);
    await expect(
      asUser(t, firstStudent).query(api.cohortEnrollments.listForCohort, { cohortId: secondCohort }),
    ).rejects.toThrow(/Not enrolled/);

    const ownerRows = await asUser(t, ownerId).query(api.cohortEnrollments.listForCohort, {
      cohortId: secondCohort,
    });
    expect(ownerRows.map((row) => row._id)).toEqual([secondEnrollment]);
  });

  it('protects the owner and supports ownership transfer to an active org_admin', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.transfer@gmail.com');
    const nextOwnerId = await seedUser(t, 'next.owner@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'transfer');
    const nextOwnerMembership = await inviteAndAccept(
      t,
      ownerId,
      organizationId,
      nextOwnerId,
      'next.owner@gmail.com',
      'org_admin',
    );
    const ownerMembership = await t.run((ctx) =>
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', ownerId))
        .first(),
    );

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.updateRole, {
        membershipId: ownerMembership!._id,
        role: 'student',
      }),
    ).rejects.toThrow(/Transfer organization ownership/);
    await expect(
      asUser(t, nextOwnerId).mutation(api.organizations.setArchived, { organizationId, archived: true }),
    ).rejects.toThrow(/owner required/);

    await asUser(t, ownerId).mutation(api.organizations.transferOwnership, {
      organizationId,
      newOwnerUserId: nextOwnerId,
    });
    await asUser(t, nextOwnerId).mutation(api.organizations.setArchived, { organizationId, archived: true });
    const organization = await t.run((ctx) => ctx.db.get(organizationId));
    expect(organization).toMatchObject({ ownerUserId: nextOwnerId, status: 'archived' });

    await asUser(t, nextOwnerId).mutation(api.organizationMemberships.updateStatus, {
      membershipId: ownerMembership!._id,
      status: 'revoked',
    });
    const formerOwnerMembership = await t.run((ctx) => ctx.db.get(ownerMembership!._id));
    expect(formerOwnerMembership?.status).toBe('revoked');
    expect(nextOwnerMembership).toBeDefined();
  });

  it('rejects corrupted cross-tenant enrollment rows before mutation', async () => {
    const t = makeConvexTest();
    const ownerA = await seedUser(t, 'owner.integrity.a@gmail.com');
    const ownerB = await seedUser(t, 'owner.integrity.b@gmail.com');
    const student = await seedUser(t, 'student.integrity@gmail.com');
    const organizationA = await createOrganization(t, ownerA, 'integrity-a');
    const organizationB = await createOrganization(t, ownerB, 'integrity-b');
    const cohortB = await asUser(t, ownerB).mutation(api.cohorts.create, {
      organizationId: organizationB,
      name: 'Tenant B cohort',
    });
    const corruptEnrollment = await t.run((ctx) =>
      ctx.db.insert('cohortEnrollments', {
        organizationId: organizationA,
        cohortId: cohortB,
        email: 'student.integrity@gmail.com',
        userId: student,
        status: 'active',
        invitedBy: ownerA,
        invitedAt: Date.now(),
        enrolledAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    await expect(
      asUser(t, ownerA).mutation(api.cohortEnrollments.updateStatus, {
        enrollmentId: corruptEnrollment,
        status: 'completed',
      }),
    ).rejects.toThrow(/cross-tenant/);
    await expect(asUser(t, student).query(api.cohortEnrollments.listMine, {})).resolves.toEqual([]);
    await expect(asUser(t, student).query(api.cohorts.listMine, {})).resolves.toEqual([]);
  });

  it('does not activate expired or cross-tenant cohort invitations when membership is accepted', async () => {
    const t = makeConvexTest();
    const ownerA = await seedUser(t, 'owner.activation.a@gmail.com');
    const ownerB = await seedUser(t, 'owner.activation.b@gmail.com');
    const studentId = await seedUser(t, 'student.activation@gmail.com');
    const organizationA = await createOrganization(t, ownerA, 'activation-a');
    const organizationB = await createOrganization(t, ownerB, 'activation-b');
    const cohortA = await asUser(t, ownerA).mutation(api.cohorts.create, {
      organizationId: organizationA,
      name: 'Tenant A cohort',
    });
    const cohortB = await asUser(t, ownerB).mutation(api.cohorts.create, {
      organizationId: organizationB,
      name: 'Tenant B cohort',
    });
    const expiredEnrollmentId = await asUser(t, ownerA).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId: cohortA,
      email: 'student.activation@gmail.com',
    });
    const membership = await t.run((ctx) =>
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_email', (q) =>
          q.eq('organizationId', organizationA).eq('email', 'student.activation@gmail.com'),
        )
        .first(),
    );
    const crossTenantEnrollmentId = await t.run((ctx) =>
      ctx.db.insert('cohortEnrollments', {
        organizationId: organizationA,
        cohortId: cohortB,
        email: 'student.activation@gmail.com',
        userId: studentId,
        status: 'invited',
        invitedBy: ownerA,
        invitedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        updatedAt: Date.now(),
      }),
    );
    await t.run((ctx) => ctx.db.patch(expiredEnrollmentId, { expiresAt: Date.now() - 1 }));

    await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, {
      membershipId: membership!._id,
    });
    const rows = await t.run(async (ctx) => ({
      expired: await ctx.db.get(expiredEnrollmentId),
      crossTenant: await ctx.db.get(crossTenantEnrollmentId),
    }));
    expect(rows.expired?.status).toBe('invited');
    expect(rows.crossTenant?.status).toBe('invited');
    await expect(asUser(t, studentId).query(api.cohortEnrollments.listMine, {})).resolves.toEqual([]);
  });

  it('allows only the enrolled student to withdraw their active enrollment', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.withdraw@gmail.com');
    const studentId = await seedUser(t, 'student.withdraw@gmail.com');
    const otherId = await seedUser(t, 'other.withdraw@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'withdraw');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Withdrawal cohort',
    });
    const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId,
      email: 'student.withdraw@gmail.com',
    });
    const invitation = await t.run((ctx) =>
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_email', (q) =>
          q.eq('organizationId', organizationId).eq('email', 'student.withdraw@gmail.com'),
        )
        .first(),
    );
    await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, {
      membershipId: invitation!._id,
    });

    await expect(asUser(t, otherId).mutation(api.cohortEnrollments.withdraw, { enrollmentId })).rejects.toThrow(
      /not found/i,
    );
    await asUser(t, studentId).mutation(api.cohortEnrollments.withdraw, { enrollmentId });
    const enrollment = await t.run((ctx) => ctx.db.get(enrollmentId));
    expect(enrollment?.status).toBe('withdrawn');
  });

  it('blocks new memberships, cohorts, and enrollments while an organization is archived', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.archived@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'archived');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Existing cohort',
    });
    const invitedId = await seedUser(t, 'student.before.archive@gmail.com');
    const pendingMembership = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'student.before.archive@gmail.com',
      role: 'student',
    });
    await asUser(t, ownerId).mutation(api.organizations.setArchived, { organizationId, archived: true });

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.after.archive@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, ownerId).mutation(api.cohorts.create, {
        organizationId,
        name: 'New cohort',
      }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
        cohortId,
        email: 'student.after.archive@gmail.com',
      }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, invitedId).mutation(api.organizationMemberships.acceptInvitation, {
        membershipId: pendingMembership,
      }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, ownerId).mutation(api.organizations.update, { organizationId, name: 'Renamed while archived' }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, ownerId).mutation(api.cohorts.update, { cohortId, name: 'Renamed while archived' }),
    ).rejects.toThrow(/archived/);

    const studentId = await seedUser(t, 'student.archived-member@gmail.com');
    await t.run((ctx) => ctx.db.patch(organizationId, { status: 'active', isActive: true }));
    const studentMembership = await inviteAndAccept(
      t,
      ownerId,
      organizationId,
      studentId,
      'student.archived-member@gmail.com',
      'student',
    );
    const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId,
      email: 'student.archived-member@gmail.com',
    });
    await asUser(t, ownerId).mutation(api.organizations.setArchived, { organizationId, archived: true });
    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.updateRole, {
        membershipId: studentMembership,
        role: 'coordinator',
      }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
        membershipId: studentMembership,
        status: 'suspended',
      }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, { enrollmentId, status: 'completed' }),
    ).rejects.toThrow(/archived/);
    await expect(t.run((ctx) => ctx.db.get(studentMembership))).resolves.toMatchObject({
      role: 'student',
      status: 'active',
    });
    // Taking access away stays possible while archived.
    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, { enrollmentId, status: 'removed' }),
    ).resolves.toEqual({ success: true });
    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
        membershipId: studentMembership,
        status: 'revoked',
      }),
    ).resolves.toEqual({ success: true });

    // Recovery path stays open: the owner can unarchive and edit again.
    await asUser(t, ownerId).mutation(api.organizations.setArchived, { organizationId, archived: false });
    await expect(
      asUser(t, ownerId).mutation(api.organizations.update, { organizationId, name: 'Renamed after restore' }),
    ).resolves.toMatchObject({ success: true });
  });

  it('projects membership listings to UI fields without email-delivery metadata', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.projection@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'projection');
    await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'student.projection@gmail.com',
      role: 'student',
    });

    const memberships = await asUser(t, ownerId).query(api.organizationMemberships.listForOrganization, {
      organizationId,
    });
    expect(memberships.length).toBe(2);
    const invited = memberships.find((membership) => membership.status === 'invited');
    expect(invited).toMatchObject({
      email: 'student.projection@gmail.com',
      role: 'student',
      invitationEmailStatus: 'pending',
    });
    for (const membership of memberships) {
      expect(Object.keys(membership).sort()).toEqual(
        ['_id', 'email', 'expiresAt', 'invitationEmailStatus', 'invitedAt', 'role', 'status', 'userId'].filter(
          (key) => (membership as Record<string, unknown>)[key] !== undefined,
        ),
      );
      expect(membership).not.toHaveProperty('invitationEmailProviderId');
      expect(membership).not.toHaveProperty('invitationEmailAttempt');
      expect(membership).not.toHaveProperty('invitedBy');
    }
  });

  it('does not silently restore revoked memberships or duplicate active invitations', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.lifecycle@gmail.com');
    const studentId = await seedUser(t, 'student.lifecycle@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'lifecycle');
    const membershipId = await inviteAndAccept(
      t,
      ownerId,
      organizationId,
      studentId,
      'student.lifecycle@gmail.com',
      'student',
    );

    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.lifecycle@gmail.com',
        role: 'student',
      }),
    ).rejects.toThrow(/already exists/);

    await asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
      membershipId,
      status: 'revoked',
    });
    await expect(
      asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
        membershipId,
        status: 'active',
      }),
    ).rejects.toThrow(/Use invite/);

    const restoredInvitation = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
      organizationId,
      email: 'student.lifecycle@gmail.com',
      role: 'student',
    });
    expect(restoredInvitation).toBe(membershipId);
    const pending = await t.run((ctx) => ctx.db.get(membershipId));
    expect(pending?.status).toBe('invited');
  });

  it('honors legacy createdBy and isActive fields until old organizations are migrated', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'legacy.owner@gmail.com');
    const organizationId = await t.run(async (ctx) => {
      const now = Date.now();
      const id = await ctx.db.insert('organizations', {
        name: 'Legacy Academy',
        slug: 'legacy-academy',
        isActive: true,
        planCode: 'pro_3m_150',
        seatLimit: 100,
        createdBy: ownerId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('organizationMemberships', {
        organizationId: id,
        email: 'legacy.owner@gmail.com',
        userId: ownerId,
        role: 'org_admin',
        status: 'active',
        invitedBy: ownerId,
        invitedAt: now,
        acceptedAt: now,
        updatedAt: now,
      });
      return id;
    });

    await asUser(t, ownerId).mutation(api.organizations.setArchived, { organizationId, archived: true });
    const organization = await t.run((ctx) => ctx.db.get(organizationId));
    expect(organization).toMatchObject({ status: 'archived', isActive: false });
    expect(organization?.ownerUserId).toBeUndefined();
  });

  it('enforces conservative enrollment status transitions', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.transitions@gmail.com');
    await seedUser(t, 'student.transitions@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'transitions');
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
      organizationId,
      name: 'Transitions cohort',
    });
    const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId,
      email: 'student.transitions@gmail.com',
    });

    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, {
        enrollmentId,
        status: 'completed',
      }),
    ).rejects.toThrow(/Invalid enrollment transition/);
    await asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, {
      enrollmentId,
      status: 'removed',
    });
    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, {
        enrollmentId,
        status: 'active',
      }),
    ).rejects.toThrow(/Invalid enrollment transition/);
  });
});

/** An org_admin, one cohort, and a student who accepted their cohort invitation (active enrollment). */
async function setupEnrolledStudent(t: ConvexTestHarness, suffix: string) {
  const studentEmail = `student.${suffix}@gmail.com`;
  const ownerId = await seedUser(t, `owner.${suffix}@gmail.com`);
  const studentId = await seedUser(t, studentEmail);
  const organizationId = await createOrganization(t, ownerId, suffix);
  const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name: 'First cohort' });
  const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
    cohortId,
    email: studentEmail,
  });
  const membership = await t.run((ctx) =>
    ctx.db
      .query('organizationMemberships')
      .withIndex('by_organization_email', (q) => q.eq('organizationId', organizationId).eq('email', studentEmail))
      .first(),
  );
  if (!membership) throw new Error('Expected student membership');
  await asUser(t, studentId).mutation(api.organizationMemberships.acceptInvitation, { membershipId: membership._id });
  return { ownerId, studentId, studentEmail, organizationId, cohortId, enrollmentId, membershipId: membership._id };
}

describe('cohort enrollment eligibility', () => {
  it('refuses a second enrollment in the same cohort for an enrolled or pending student', async () => {
    const t = makeConvexTest();
    const { ownerId, studentEmail, cohortId, enrollmentId } = await setupEnrolledStudent(t, 'duplicate-enrollment');
    const pendingEmail = 'pending.duplicate-enrollment@gmail.com';
    await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, { cohortId, email: pendingEmail });

    for (const email of [studentEmail, pendingEmail]) {
      await expect(
        asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, { cohortId, email }),
      ).rejects.toThrow('Student already has an enrollment in this cohort');
    }
    const rows = await asUser(t, ownerId).query(api.cohortEnrollments.listForCohort, { cohortId });
    expect(rows.map((row) => [row.email, row.status])).toEqual([
      [studentEmail, 'active'],
      [pendingEmail, 'invited'],
    ]);
    expect(rows[0]._id).toBe(enrollmentId);
  });

  it('enrolls only members whose organization role is student', async () => {
    const t = makeConvexTest();
    const ownerId = await seedUser(t, 'owner.enroll-roles@gmail.com');
    const coordinatorId = await seedUser(t, 'coordinator.enroll-roles@gmail.com');
    const organizationId = await createOrganization(t, ownerId, 'enroll-roles');
    await inviteAndAccept(
      t,
      ownerId,
      organizationId,
      coordinatorId,
      'coordinator.enroll-roles@gmail.com',
      'coordinator',
    );
    const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, { organizationId, name: 'Roles cohort' });

    for (const email of ['coordinator.enroll-roles@gmail.com', 'owner.enroll-roles@gmail.com']) {
      await expect(
        asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, { cohortId, email }),
      ).rejects.toThrow('Only student organization members can be enrolled');
    }
    await expect(asUser(t, ownerId).query(api.cohortEnrollments.listForCohort, { cohortId })).resolves.toEqual([]);
  });

  // Leaving the organization must end institutional access: an org_admin reads the
  // progress of active cohort students without consent, so no path may re-open it.
  it.each(['suspended', 'revoked'] as const)(
    'once a student membership is %s, hides its enrollment and blocks re-enrollment and reactivation',
    async (membershipStatus) => {
      const t = makeConvexTest();
      const { ownerId, studentId, studentEmail, organizationId, enrollmentId, membershipId } =
        await setupEnrolledStudent(t, `left-${membershipStatus}`);
      const asStudent = asUser(t, studentId);
      await expect(asStudent.query(api.cohortEnrollments.listMine, {})).resolves.toMatchObject([
        { _id: enrollmentId, status: 'active' },
      ]);

      await asUser(t, ownerId).mutation(api.organizationMemberships.updateStatus, {
        membershipId,
        status: membershipStatus,
      });
      await expect(asStudent.query(api.cohortEnrollments.listMine, {})).resolves.toEqual([]);

      const secondCohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
        organizationId,
        name: 'Second cohort',
      });
      await expect(
        asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
          cohortId: secondCohortId,
          email: studentEmail,
        }),
      ).rejects.toThrow('Student organization membership is not eligible');
      await expect(
        asUser(t, ownerId).query(api.cohortEnrollments.listForCohort, { cohortId: secondCohortId }),
      ).resolves.toEqual([]);

      await asStudent.mutation(api.cohortEnrollments.withdraw, { enrollmentId });
      await expect(
        asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, { enrollmentId, status: 'active' }),
      ).rejects.toThrow('Student must have an active organization membership');
      await expect(t.run((ctx) => ctx.db.get(enrollmentId))).resolves.toMatchObject({ status: 'withdrawn' });
    },
  );

  it('does not let a student turn a removed enrollment into a reactivatable withdrawal', async () => {
    const t = makeConvexTest();
    const { ownerId, studentId, enrollmentId } = await setupEnrolledStudent(t, 'removed-withdrawal');
    await asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, { enrollmentId, status: 'removed' });

    await expect(asUser(t, studentId).mutation(api.cohortEnrollments.withdraw, { enrollmentId })).rejects.toThrow(
      'Enrollment cannot be withdrawn',
    );
    await expect(
      asUser(t, ownerId).mutation(api.cohortEnrollments.updateStatus, { enrollmentId, status: 'active' }),
    ).rejects.toThrow(/Invalid enrollment transition/);
    await expect(t.run((ctx) => ctx.db.get(enrollmentId))).resolves.toMatchObject({ status: 'removed' });
  });
});
