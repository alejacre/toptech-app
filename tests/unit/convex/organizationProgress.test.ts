// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { ORGANIZATION_PROGRESS_CONSENT_VERSION } from '../../../src/lib/constants/organization-progress';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

beforeEach(() => {
  vi.stubEnv('ORGANIZATION_PROGRESS_ENABLED', 'true');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function seedUser(t: ConvexTestHarness, email: string): Promise<Id<'users'>> {
  return t.run((ctx) => ctx.db.insert('users', { email, name: email, createdAt: 10 }));
}

async function seedOrganizationContext(
  t: ConvexTestHarness,
  suffix: string,
  studentId?: Id<'users'>,
): Promise<{
  ownerId: Id<'users'>;
  coordinatorId: Id<'users'>;
  studentId: Id<'users'>;
  organizationId: Id<'organizations'>;
  ownerMembershipId: Id<'organizationMemberships'>;
  coordinatorMembershipId: Id<'organizationMemberships'>;
  studentMembershipId: Id<'organizationMemberships'>;
  cohortId: Id<'cohorts'>;
  enrollmentId: Id<'cohortEnrollments'>;
}> {
  const ownerId = await seedUser(t, `owner-${suffix}@example.com`);
  const coordinatorId = await seedUser(t, `coordinator-${suffix}@example.com`);
  const resolvedStudentId = studentId ?? (await seedUser(t, `student-${suffix}@example.com`));

  return t.run(async (ctx) => {
    const now = 100;
    const organizationId = await ctx.db.insert('organizations', {
      name: `Academy ${suffix}`,
      slug: `academy-${suffix}`,
      status: 'active',
      ownerUserId: ownerId,
      createdBy: ownerId,
      createdAt: now,
      updatedAt: now,
    });
    const ownerMembershipId = await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: `owner-${suffix}@example.com`,
      userId: ownerId,
      role: 'org_admin',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      acceptedAt: now,
      updatedAt: now,
    });
    const coordinatorMembershipId = await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: `coordinator-${suffix}@example.com`,
      userId: coordinatorId,
      role: 'coordinator',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      acceptedAt: now,
      updatedAt: now,
    });
    const student = await ctx.db.get(resolvedStudentId);
    const studentMembershipId = await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: student?.email ?? `student-${suffix}@example.com`,
      userId: resolvedStudentId,
      role: 'student',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      acceptedAt: now,
      updatedAt: now,
    });
    const cohortId = await ctx.db.insert('cohorts', {
      organizationId,
      name: `Cohort ${suffix}`,
      status: 'active',
      createdBy: ownerId,
      createdAt: now,
      updatedAt: now,
    });
    const enrollmentId = await ctx.db.insert('cohortEnrollments', {
      organizationId,
      cohortId,
      email: student?.email ?? `student-${suffix}@example.com`,
      userId: resolvedStudentId,
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      enrolledAt: now,
      updatedAt: now,
    });

    return {
      ownerId,
      coordinatorId,
      studentId: resolvedStudentId,
      organizationId,
      ownerMembershipId,
      coordinatorMembershipId,
      studentMembershipId,
      cohortId,
      enrollmentId,
    };
  });
}

async function seedSensitiveProgress(t: ConvexTestHarness, studentId: Id<'users'>): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert('userProfiles', {
      userId: studentId,
      summary: 'SECRET PROFILE SUMMARY',
      rawResponses: [{ question: 'Private?', response: 'SECRET RESPONSE', responseMethod: 'text' }],
      createdAt: 200,
      updatedAt: 210,
    });
    const jobApplicationId = await ctx.db.insert('jobApplications', {
      userId: studentId,
      company: 'SECRET COMPANY',
      role: 'SECRET ROLE',
      notes: 'SECRET JOB NOTES',
      status: 'applied',
      createdAt: 300,
      updatedAt: 310,
    });
    await ctx.db.insert('cvRoasts', {
      userId: studentId,
      cvContent: 'SECRET CV CONTENT',
      brutalityLevel: 'honest',
      jobApplicationId,
      analysis: {
        atsScore: { score: 82, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
        overallScore: 82,
        percentile: 'top 20%',
        sixSecondVerdict: 'SECRET VERDICT',
        sections: [],
        hardTruths: [],
        quickWins: [],
        recruiterPerspective: 'SECRET RECRUITER NOTES',
      },
      createdAt: 400,
    });
    await ctx.db.insert('userMilestones', {
      userId: studentId,
      key: 'cv_updated',
      status: 'completed',
      source: 'manual',
      evidenceType: 'note',
      evidenceNote: 'SECRET MILESTONE EVIDENCE',
      startedAt: 500,
      completedAt: 510,
      createdAt: 500,
      updatedAt: 510,
    });
  });
}

describe('organization progress consent and access', () => {
  it('requires authentication for consent state and changes', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'authentication');

    await expect(t.query(api.organizationProgress.listMine, {})).rejects.toThrow(/Not authenticated/);
    await expect(
      t.mutation(api.organizationProgress.grant, {
        organizationId: context.organizationId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Not authenticated/);
    await expect(t.mutation(api.organizationProgress.revokeAll, {})).rejects.toThrow(/Not authenticated/);
    await expect(t.query(api.organizationProgress.getMyPrivacyExportMetadata, {})).rejects.toThrow(/Not authenticated/);
    await expect(
      t.action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Not authenticated/);
  });

  it('blocks direct grants and reads while disabled but keeps list, revoke, revoke-all, and export available', async () => {
    const t = makeConvexTest();
    const studentId = await seedUser(t, 'disabled-mode-student@example.com');
    const first = await seedOrganizationContext(t, 'disabled-first', studentId);
    const second = await seedOrganizationContext(t, 'disabled-second', studentId);
    const third = await seedOrganizationContext(t, 'disabled-third', studentId);
    const student = asUser(t, studentId);

    await student.mutation(api.organizationProgress.grant, {
      organizationId: first.organizationId,
      scopes: ['journey_progress'],
    });
    await student.mutation(api.organizationProgress.grant, {
      organizationId: second.organizationId,
      scopes: ['journey_progress'],
    });
    await asUser(t, first.ownerId).action(api.organizationProgress.readForOrganization, {
      organizationId: first.organizationId,
      cohortId: first.cohortId,
      studentUserId: studentId,
      scopes: ['journey_progress'],
    });

    vi.stubEnv('ORGANIZATION_PROGRESS_ENABLED', 'false');

    await expect(
      student.mutation(api.organizationProgress.grant, {
        organizationId: third.organizationId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Organization progress sharing is disabled/);
    await expect(
      asUser(t, first.ownerId).action(api.organizationProgress.readForOrganization, {
        organizationId: first.organizationId,
        cohortId: first.cohortId,
        studentUserId: studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Organization progress sharing is disabled/);

    const listed = await student.query(api.organizationProgress.listMine, {});
    expect(listed).toHaveLength(3);
    expect(listed.filter((row) => row.consent?.status === 'granted')).toHaveLength(2);

    await expect(
      student.mutation(api.organizationProgress.revoke, { organizationId: first.organizationId }),
    ).resolves.toEqual({ changed: true, revokedCount: 1 });
    await expect(student.mutation(api.organizationProgress.revokeAll, {})).resolves.toEqual({ changed: true });

    const paginationOpts = { cursor: null, numItems: 100 };
    const [metadata, consents, events, audit] = await Promise.all([
      student.query(api.organizationProgress.getMyPrivacyExportMetadata, {}),
      student.query(api.organizationProgress.listMyConsentsPage, { paginationOpts }),
      student.query(api.organizationProgress.listMyConsentEventsPage, { paginationOpts }),
      student.query(api.organizationProgress.listMyReadAuditPage, { paginationOpts }),
    ]);
    expect(metadata.revokedAllAt).toEqual(expect.any(Number));
    expect(consents.page).toHaveLength(2);
    expect(events.page.length).toBeGreaterThanOrEqual(4);
    expect(audit.page).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect())).toHaveLength(1);
  });

  it('fails closed on duplicate current consent while preserving revocation', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'duplicate-consent');
    await t.run(async (ctx) => {
      for (const grantedAt of [100, 101]) {
        await ctx.db.insert('organizationProgressConsents', {
          userId: context.studentId,
          organizationId: context.organizationId,
          policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
          scopes: ['journey_progress'],
          status: 'granted',
          grantedAt,
          createdAt: grantedAt,
          updatedAt: grantedAt,
        });
      }
    });

    await expect(
      asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
        organizationId: context.organizationId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Ambiguous organization progress consent state/);
    await expect(
      asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Ambiguous organization progress consent state/);

    await expect(
      asUser(t, context.studentId).mutation(api.organizationProgress.revoke, {
        organizationId: context.organizationId,
      }),
    ).resolves.toEqual({ changed: true, revokedCount: 2 });
    expect(await t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect())).toEqual([]);
  });

  it('grants, updates, and revokes idempotently while preserving versioned events', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'lifecycle');
    const student = asUser(t, context.studentId);

    const first = await student.mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['tool_activity', 'journey_progress', 'tool_activity'],
    });
    const retry = await student.mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress', 'tool_activity'],
    });
    const update = await student.mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });
    const revoke = await student.mutation(api.organizationProgress.revoke, {
      organizationId: context.organizationId,
    });
    const revokeRetry = await student.mutation(api.organizationProgress.revoke, {
      organizationId: context.organizationId,
    });
    const regrant = await student.mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['milestone_progress'],
    });
    const revokeAll = await student.mutation(api.organizationProgress.revokeAll, {});
    const revokeAllRetry = await student.mutation(api.organizationProgress.revokeAll, {});

    expect(first).toMatchObject({
      changed: true,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes: ['journey_progress', 'tool_activity'],
    });
    expect(retry).toMatchObject({ consentId: first.consentId, changed: false });
    expect(update).toMatchObject({ consentId: first.consentId, changed: true, scopes: ['journey_progress'] });
    expect(revoke).toEqual({ changed: true, revokedCount: 1 });
    expect(revokeRetry).toEqual({ changed: false, revokedCount: 0 });
    expect(regrant).toMatchObject({
      consentId: first.consentId,
      changed: true,
      scopes: ['milestone_progress'],
    });
    expect(revokeAll).toEqual({ changed: true });
    expect(revokeAllRetry).toEqual({ changed: false });

    const stored = await t.run(async (ctx) => ({
      consent: await ctx.db.get(first.consentId),
      privacyState: await ctx.db
        .query('organizationProgressPrivacyState')
        .withIndex('by_user', (q) => q.eq('userId', context.studentId))
        .first(),
      events: await ctx.db
        .query('organizationProgressConsentEvents')
        .withIndex('by_consent_at', (q) => q.eq('consentId', first.consentId))
        .collect(),
      allEvents: await ctx.db
        .query('organizationProgressConsentEvents')
        .withIndex('by_user_at', (q) => q.eq('userId', context.studentId))
        .collect(),
    }));
    expect(stored.consent).toMatchObject({
      status: 'granted',
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes: ['milestone_progress'],
    });
    expect(stored.privacyState?.revokedAllAt).toBeGreaterThan(stored.consent?.grantedAt ?? 0);
    expect(stored.events.map((event) => event.action)).toEqual(['granted', 'updated', 'revoked', 'granted']);
    expect(stored.allEvents.map((event) => event.action)).toEqual([
      'granted',
      'updated',
      'revoked',
      'granted',
      'revoked_all',
    ]);
    expect(stored.events[0]).toMatchObject({
      consentId: first.consentId,
      userId: context.studentId,
      organizationId: context.organizationId,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      action: 'granted',
      scopes: ['journey_progress', 'tool_activity'],
      at: expect.any(Number),
    });
    expect(
      stored.events.every(
        (event) =>
          event.consentId === first.consentId &&
          event.userId === context.studentId &&
          event.organizationId === context.organizationId &&
          event.policyVersion === ORGANIZATION_PROGRESS_CONSENT_VERSION,
      ),
    ).toBe(true);
    expect(stored.allEvents.at(-1)).toMatchObject({
      userId: context.studentId,
      action: 'revoked_all',
      scopes: [],
      at: stored.privacyState?.revokedAllAt,
    });
    expect(stored.allEvents.at(-1)).not.toHaveProperty('consentId');
    expect(stored.allEvents.at(-1)).not.toHaveProperty('organizationId');
  });

  it('requires the current policy version and re-consent before institutional access', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'version');
    await t.run((ctx) =>
      ctx.db.insert('organizationProgressConsents', {
        userId: context.studentId,
        organizationId: context.organizationId,
        policyVersion: '2026-07-01',
        scopes: ['journey_progress'],
        status: 'granted',
        grantedAt: 100,
        createdAt: 100,
        updatedAt: 100,
      }),
    );

    const coordinator = asUser(t, context.coordinatorId);
    await expect(
      coordinator.action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Current organization progress consent required/);

    const listed = await asUser(t, context.studentId).query(api.organizationProgress.listMine, {});
    expect(listed[0]).toMatchObject({
      requiresReconsent: true,
      hasRevocableConsent: true,
      consent: null,
    });

    await asUser(t, context.studentId).mutation(api.organizationProgress.revoke, {
      organizationId: context.organizationId,
    });
    const revoked = await asUser(t, context.studentId).query(api.organizationProgress.listMine, {});
    expect(revoked[0]).toMatchObject({
      requiresReconsent: false,
      hasRevocableConsent: false,
      consent: null,
    });

    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });
    await expect(
      coordinator.action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['journey_progress'],
      }),
    ).resolves.toMatchObject({ policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION });
  });

  it('keeps consent isolated to one organization', async () => {
    const t = makeConvexTest();
    const studentId = await seedUser(t, 'shared-student@example.com');
    const organizationA = await seedOrganizationContext(t, 'tenant-a', studentId);
    const organizationB = await seedOrganizationContext(t, 'tenant-b', studentId);

    await asUser(t, studentId).mutation(api.organizationProgress.grant, {
      organizationId: organizationA.organizationId,
      scopes: ['journey_progress'],
    });

    await expect(
      asUser(t, organizationA.coordinatorId).action(api.organizationProgress.readForOrganization, {
        organizationId: organizationA.organizationId,
        cohortId: organizationA.cohortId,
        studentUserId: studentId,
        scopes: ['journey_progress'],
      }),
    ).resolves.toMatchObject({ organizationId: organizationA.organizationId });
    await expect(
      asUser(t, organizationB.coordinatorId).action(api.organizationProgress.readForOrganization, {
        organizationId: organizationB.organizationId,
        cohortId: organizationB.cohortId,
        studentUserId: studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Current organization progress consent required/);
    await expect(
      asUser(t, organizationB.coordinatorId).action(api.organizationProgress.readForOrganization, {
        organizationId: organizationA.organizationId,
        cohortId: organizationA.cohortId,
        studentUserId: studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Active organization membership required/);
  });

  it('denies access when membership, enrollment, or cohort eligibility is no longer active', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'eligibility');
    const student = asUser(t, context.studentId);
    const coordinator = asUser(t, context.coordinatorId);
    const read = () =>
      coordinator.action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['journey_progress'] as const,
      });

    await student.mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });

    await t.run((ctx) => ctx.db.patch(context.coordinatorMembershipId, { status: 'suspended' }));
    await expect(read()).rejects.toThrow(/Active organization membership required/);

    await t.run((ctx) => ctx.db.patch(context.coordinatorMembershipId, { status: 'revoked' }));
    await expect(read()).rejects.toThrow(/Active organization membership required/);

    await t.run((ctx) =>
      ctx.db.patch(context.coordinatorMembershipId, {
        status: 'active',
        role: 'student',
      }),
    );
    await expect(read()).rejects.toThrow(/Institutional reader role required/);

    await t.run((ctx) => ctx.db.patch(context.coordinatorMembershipId, { role: 'coordinator' }));
    await t.run((ctx) => ctx.db.patch(context.studentMembershipId, { status: 'suspended' }));
    await expect(read()).rejects.toThrow(/Active student membership required/);

    await t.run((ctx) => ctx.db.patch(context.studentMembershipId, { status: 'revoked' }));
    await expect(read()).rejects.toThrow(/Active student membership required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.studentMembershipId, { status: 'active' });
      await ctx.db.patch(context.enrollmentId, { status: 'removed' });
    });
    await expect(read()).rejects.toThrow(/Eligible cohort enrollment required/);

    await t.run((ctx) => ctx.db.patch(context.enrollmentId, { status: 'completed' }));
    await expect(read()).rejects.toThrow(/Eligible cohort enrollment required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.enrollmentId, { status: 'active' });
      await ctx.db.patch(context.cohortId, { status: 'completed' });
    });
    await expect(read()).rejects.toThrow(/Eligible cohort required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.cohortId, { status: 'archived' });
    });
    await expect(read()).rejects.toThrow(/Eligible cohort required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.cohortId, { status: 'active' });
      await ctx.db.patch(context.organizationId, { status: 'archived' });
    });
    await expect(read()).rejects.toThrow(/Organization is archived/);

    const audits = await t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect());
    expect(audits).toEqual([]);
  });

  it('never lets another user consent on behalf of the student', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'impersonation');
    const attackerId = await seedUser(t, 'attacker@example.com');

    await expect(
      asUser(t, attackerId).mutation(api.organizationProgress.grant, {
        organizationId: context.organizationId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Active student membership required/);

    const rows = await t.run((ctx) => ctx.db.query('organizationProgressConsents').collect());
    expect(rows).toEqual([]);
  });

  it('lets an active org_admin read without consent, audits the read, and declares the exemption', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'admin-exempt');
    await seedSensitiveProgress(t, context.studentId);

    const result = await asUser(t, context.ownerId).action(api.organizationProgress.readForOrganization, {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['journey_progress', 'milestone_progress'],
    });

    expect(result).toMatchObject({
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      access: { readerRole: 'org_admin', consentPolicy: 'org_admin_role_exempt' },
    });
    expect(result.progress).toHaveProperty('journeyProgress');
    expect(JSON.stringify(result)).not.toContain('SECRET');

    const consents = await t.run((ctx) => ctx.db.query('organizationProgressConsents').collect());
    expect(consents).toEqual([]);
    const audits = await t.run((ctx) =>
      ctx.db
        .query('organizationProgressReadAudit')
        .withIndex('by_student_at', (q) => q.eq('studentUserId', context.studentId))
        .collect(),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      readerMembershipId: context.ownerMembershipId,
      readerUserId: context.ownerId,
      readerRole: 'org_admin',
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes: ['journey_progress', 'milestone_progress'],
    });
  });

  it('declares the coordinator consent policy on consented reads', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'coordinator-policy');
    const input = {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['journey_progress' as const],
    };

    await expect(
      asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, input),
    ).rejects.toThrow(/Current organization progress consent required/);

    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });
    await expect(
      asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, input),
    ).resolves.toMatchObject({
      access: { readerRole: 'coordinator', consentPolicy: 'coordinator_consent_required' },
    });
  });

  it('keeps the structural checks for org_admin readers and never audits denied reads', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'admin-structural');
    const read = () =>
      asUser(t, context.ownerId).action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['journey_progress'] as const,
      });

    await t.run((ctx) => ctx.db.patch(context.ownerMembershipId, { status: 'suspended' }));
    await expect(read()).rejects.toThrow(/Active organization membership required/);

    await t.run((ctx) => ctx.db.patch(context.ownerMembershipId, { status: 'revoked' }));
    await expect(read()).rejects.toThrow(/Active organization membership required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.ownerMembershipId, { status: 'active' });
      await ctx.db.patch(context.enrollmentId, { status: 'completed' });
    });
    await expect(read()).rejects.toThrow(/Eligible cohort enrollment required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.enrollmentId, { status: 'active' });
      await ctx.db.patch(context.cohortId, { status: 'completed' });
    });
    await expect(read()).rejects.toThrow(/Eligible cohort required/);

    await t.run(async (ctx) => {
      await ctx.db.patch(context.cohortId, { status: 'active' });
      await ctx.db.patch(context.organizationId, { status: 'archived' });
    });
    await expect(read()).rejects.toThrow(/Organization is archived/);

    const audits = await t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect());
    expect(audits).toEqual([]);
  });

  it('denies cross-tenant org_admin reads', async () => {
    const t = makeConvexTest();
    const studentId = await seedUser(t, 'cross-tenant-student@example.com');
    const organizationA = await seedOrganizationContext(t, 'cross-a', studentId);
    const organizationB = await seedOrganizationContext(t, 'cross-b');

    // The admin of B holds no membership in A.
    await expect(
      asUser(t, organizationB.ownerId).action(api.organizationProgress.readForOrganization, {
        organizationId: organizationA.organizationId,
        cohortId: organizationA.cohortId,
        studentUserId: studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Active organization membership required/);

    // A foreign cohort cannot be smuggled under the admin's own organization.
    await expect(
      asUser(t, organizationB.ownerId).action(api.organizationProgress.readForOrganization, {
        organizationId: organizationB.organizationId,
        cohortId: organizationA.cohortId,
        studentUserId: studentId,
        scopes: ['journey_progress'],
      }),
    ).rejects.toThrow(/Active student membership required|Eligible cohort required/);

    const audits = await t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect());
    expect(audits).toEqual([]);
  });

  it('discards an in-flight read and writes no audit when authorization changes mid-read', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'mid-read');
    const finalizeInput = {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['journey_progress' as const],
    };

    // Consent revoked between the authorizing query and the finalize mutation.
    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });
    await asUser(t, context.studentId).mutation(api.organizationProgress.revoke, {
      organizationId: context.organizationId,
    });
    await expect(
      asUser(t, context.coordinatorId).mutation(internal.organizationProgress.finalizeRead, {
        ...finalizeInput,
        readerRole: 'coordinator',
      }),
    ).rejects.toThrow(/Current organization progress consent required/);

    // Reader role changed while the read was in flight.
    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });
    await expect(
      asUser(t, context.coordinatorId).mutation(internal.organizationProgress.finalizeRead, {
        ...finalizeInput,
        readerRole: 'org_admin',
      }),
    ).rejects.toThrow(/Reader role changed during read/);

    // org_admin membership suspended while the read was in flight.
    await t.run((ctx) => ctx.db.patch(context.ownerMembershipId, { status: 'suspended' }));
    await expect(
      asUser(t, context.ownerId).mutation(internal.organizationProgress.finalizeRead, {
        ...finalizeInput,
        readerRole: 'org_admin',
      }),
    ).rejects.toThrow(/Active organization membership required/);

    // The final release transaction independently rechecks the server gate.
    await t.run((ctx) => ctx.db.patch(context.ownerMembershipId, { status: 'active' }));
    vi.stubEnv('ORGANIZATION_PROGRESS_ENABLED', 'false');
    await expect(
      asUser(t, context.ownerId).mutation(internal.organizationProgress.finalizeRead, {
        ...finalizeInput,
        readerRole: 'org_admin',
      }),
    ).rejects.toThrow(/Organization progress sharing is disabled/);

    const audits = await t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect());
    expect(audits).toEqual([]);
  });

  it('denies ambiguous active reader memberships', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'reader-membership');
    const input = {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['journey_progress' as const],
    };

    await t.run((ctx) =>
      ctx.db.insert('organizationMemberships', {
        organizationId: context.organizationId,
        email: `coordinator-duplicate@example.com`,
        userId: context.coordinatorId,
        role: 'coordinator',
        status: 'active',
        invitedBy: context.ownerId,
        invitedAt: 200,
        acceptedAt: 200,
        updatedAt: 200,
      }),
    );
    await expect(
      asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, input),
    ).rejects.toThrow(/Active organization membership required/);
  });

  it('revokes access immediately and does not audit the blocked read', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'immediate-revoke');
    const student = asUser(t, context.studentId);
    const coordinator = asUser(t, context.coordinatorId);
    const input = {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['journey_progress' as const],
    };

    await student.mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress'],
    });
    await coordinator.action(api.organizationProgress.readForOrganization, input);
    await student.mutation(api.organizationProgress.revoke, { organizationId: context.organizationId });
    await expect(coordinator.action(api.organizationProgress.readForOrganization, input)).rejects.toThrow(
      /Current organization progress consent required/,
    );

    const audits = await t.run((ctx) =>
      ctx.db
        .query('organizationProgressReadAudit')
        .withIndex('by_student_at', (q) => q.eq('studentUserId', context.studentId))
        .collect(),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      readerMembershipId: context.coordinatorMembershipId,
      readerUserId: context.coordinatorId,
      readerMembershipAcceptedAt: 100,
      readerRole: 'coordinator',
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes: ['journey_progress'],
    });
  });

  it('revokes all organizations immediately and permits only a later explicit re-grant', async () => {
    const t = makeConvexTest();
    const studentId = await seedUser(t, 'revoke-all-student@example.com');
    const organizationA = await seedOrganizationContext(t, 'revoke-all-a', studentId);
    const organizationB = await seedOrganizationContext(t, 'revoke-all-b', studentId);
    const student = asUser(t, studentId);
    const inputA = {
      organizationId: organizationA.organizationId,
      cohortId: organizationA.cohortId,
      studentUserId: studentId,
      scopes: ['journey_progress' as const],
    };
    const inputB = {
      organizationId: organizationB.organizationId,
      cohortId: organizationB.cohortId,
      studentUserId: studentId,
      scopes: ['journey_progress' as const],
    };

    await student.mutation(api.organizationProgress.grant, {
      organizationId: organizationA.organizationId,
      scopes: ['journey_progress'],
    });
    await student.mutation(api.organizationProgress.grant, {
      organizationId: organizationB.organizationId,
      scopes: ['journey_progress'],
    });
    await student.mutation(api.organizationProgress.revokeAll, {});

    await expect(
      asUser(t, organizationA.coordinatorId).action(api.organizationProgress.readForOrganization, inputA),
    ).rejects.toThrow(/Current organization progress consent required/);
    await expect(
      asUser(t, organizationB.coordinatorId).action(api.organizationProgress.readForOrganization, inputB),
    ).rejects.toThrow(/Current organization progress consent required/);

    const listed = await student.query(api.organizationProgress.listMine, {});
    expect(listed.every((row) => row.consent?.status === 'revoked' && !row.hasRevocableConsent)).toBe(true);

    await student.mutation(api.organizationProgress.grant, {
      organizationId: organizationA.organizationId,
      scopes: ['journey_progress'],
    });
    await expect(
      asUser(t, organizationA.coordinatorId).action(api.organizationProgress.readForOrganization, inputA),
    ).resolves.toMatchObject({ organizationId: organizationA.organizationId });
    await expect(
      asUser(t, organizationB.coordinatorId).action(api.organizationProgress.readForOrganization, inputB),
    ).rejects.toThrow(/Current organization progress consent required/);

    const organizationAEvents = await t.run((ctx) =>
      ctx.db
        .query('organizationProgressConsentEvents')
        .withIndex('by_user_organization', (q) =>
          q.eq('userId', studentId).eq('organizationId', organizationA.organizationId),
        )
        .collect(),
    );
    expect(organizationAEvents.map((event) => event.action)).toEqual(['granted', 'granted']);
  });

  it('returns only requested aggregates and never returns raw professional content', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'minimal-data');
    await seedSensitiveProgress(t, context.studentId);
    await t.run((ctx) =>
      ctx.db.insert('userMilestones', {
        userId: context.studentId,
        key: 'cv_updated',
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        status: 'waived',
        source: 'org_admin',
        evidenceType: 'note',
        evidenceNote: 'SECRET ORGANIZATION EVIDENCE',
        createdAt: 600,
        updatedAt: 600,
      }),
    );
    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['journey_progress', 'milestone_progress'],
    });

    const result = await asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['journey_progress', 'milestone_progress'],
    });

    expect(result.progress).toHaveProperty('journeyProgress');
    expect(result.progress).toHaveProperty('milestoneProgress');
    expect(result.progress.milestoneProgress?.milestones).toEqual([
      expect.objectContaining({ key: 'cv_updated', status: 'completed' }),
      expect.objectContaining({ key: 'linkedin_updated', status: 'not_started' }),
    ]);
    expect(result.progress).not.toHaveProperty('toolActivity');
    expect(result.progress).not.toHaveProperty('applicationProgress');
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('SECRET');
    expect(serialized).not.toContain('COMPANY');

    await expect(
      asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, {
        organizationId: context.organizationId,
        cohortId: context.cohortId,
        studentUserId: context.studentId,
        scopes: ['tool_activity'],
      }),
    ).rejects.toThrow(/not consented/);
  });

  it('returns bounded tool and application aggregates without sensitive fields', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'activity-scopes');
    await seedSensitiveProgress(t, context.studentId);
    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['tool_activity', 'application_progress'],
    });

    const result = await asUser(t, context.coordinatorId).action(api.organizationProgress.readForOrganization, {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['tool_activity', 'application_progress'],
    });

    expect(result.progress.toolActivity).toEqual({
      cv: { count: 1, latestAt: 400, truncated: false },
      linkedin: { count: 0, latestAt: null, truncated: false },
      salary: { count: 0, latestAt: null, truncated: false },
      interview: { count: 0, latestAt: null, truncated: false },
      coverLetter: { count: 0, latestAt: null, truncated: false },
      resume: { count: 0, latestAt: null, truncated: false },
      dataCompleteness: 'complete',
    });
    expect(result.progress.applicationProgress).toEqual({
      total: 1,
      active: 1,
      applied: 1,
      interviewing: 0,
      offers: 0,
      closed: 0,
      jobsWithPreparation: 1,
      fullyPreparedJobs: 0,
      maxCompletedSteps: 1,
      latestAt: 310,
      dataCompleteness: 'complete',
    });
    expect(JSON.stringify(result)).not.toContain('SECRET');
  });

  it('reports truncation only for sources used by the requested scope', async () => {
    const t = makeConvexTest();
    const context = await seedOrganizationContext(t, 'scope-completeness');
    await t.run(async (ctx) => {
      await ctx.db.insert('jobApplications', {
        userId: context.studentId,
        company: 'Private updated company',
        role: 'Engineer',
        status: 'applied',
        createdAt: 1,
        updatedAt: 5000,
      });
      for (let index = 0; index < 9; index++) {
        await ctx.db.insert('jobApplications', {
          userId: context.studentId,
          company: `Private company ${index}`,
          role: 'Engineer',
          status: 'applied',
          createdAt: 1000 + index,
          updatedAt: 1000 + index,
        });
      }
    });
    await asUser(t, context.studentId).mutation(api.organizationProgress.grant, {
      organizationId: context.organizationId,
      scopes: ['tool_activity', 'application_progress'],
    });

    const coordinator = asUser(t, context.coordinatorId);
    const toolActivity = await coordinator.action(api.organizationProgress.readForOrganization, {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['tool_activity'],
    });
    const applicationProgress = await coordinator.action(api.organizationProgress.readForOrganization, {
      organizationId: context.organizationId,
      cohortId: context.cohortId,
      studentUserId: context.studentId,
      scopes: ['application_progress'],
    });

    expect(toolActivity.progress.toolActivity?.dataCompleteness).toBe('complete');
    expect(applicationProgress.progress.applicationProgress).toMatchObject({
      total: 8,
      latestAt: 5000,
      dataCompleteness: 'truncated',
    });
  });

  it('exports only the authenticated user records and strips reader identity', async () => {
    const t = makeConvexTest();
    const first = await seedOrganizationContext(t, 'export-first');
    const second = await seedOrganizationContext(t, 'export-second');

    await asUser(t, first.studentId).mutation(api.organizationProgress.grant, {
      organizationId: first.organizationId,
      scopes: ['journey_progress'],
    });
    await asUser(t, second.studentId).mutation(api.organizationProgress.grant, {
      organizationId: second.organizationId,
      scopes: ['journey_progress'],
    });
    await asUser(t, first.coordinatorId).action(api.organizationProgress.readForOrganization, {
      organizationId: first.organizationId,
      cohortId: first.cohortId,
      studentUserId: first.studentId,
      scopes: ['journey_progress'],
    });
    await asUser(t, second.coordinatorId).action(api.organizationProgress.readForOrganization, {
      organizationId: second.organizationId,
      cohortId: second.cohortId,
      studentUserId: second.studentId,
      scopes: ['journey_progress'],
    });

    const firstUser = asUser(t, first.studentId);
    await firstUser.mutation(api.organizationProgress.revokeAll, {});
    const paginationOpts = { cursor: null, numItems: 100 };
    const [metadata, consents, events, audit] = await Promise.all([
      firstUser.query(api.organizationProgress.getMyPrivacyExportMetadata, {}),
      firstUser.query(api.organizationProgress.listMyConsentsPage, { paginationOpts }),
      firstUser.query(api.organizationProgress.listMyConsentEventsPage, { paginationOpts }),
      firstUser.query(api.organizationProgress.listMyReadAuditPage, { paginationOpts }),
    ]);
    const serialized = JSON.stringify({ metadata, consents: consents.page, events: events.page, audit: audit.page });

    expect(consents.page).toHaveLength(1);
    expect(consents.page[0]).toMatchObject({ status: 'granted', effectiveStatus: 'revoked' });
    expect(events.page).toHaveLength(2);
    expect(events.page[0]).toMatchObject({ organization: null, action: 'revoked_all', scopes: [] });
    expect(audit.page).toHaveLength(1);
    expect(metadata).toMatchObject({
      currentPolicyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      purpose: 'educational_support_and_cohort_follow_up',
      revokedAllAt: expect.any(Number),
    });
    expect(serialized).toContain('Academy export-first');
    expect(serialized).not.toContain('Academy export-second');
    expect(serialized).not.toContain(second.studentId);
    expect(serialized).not.toContain(first.coordinatorMembershipId);
    expect(audit.page[0]).not.toHaveProperty('studentUserId');
    expect(audit.page[0]).not.toHaveProperty('readerMembershipId');
  });
});
