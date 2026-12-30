// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { getStudentAttention, type StudentProgressReportRow } from '../../../convex/lib/studentProgressReport';
import { ORGANIZATION_PROGRESS_CONSENT_VERSION } from '../../../src/lib/constants/organization-progress';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

type MembershipStatus = 'active' | 'suspended' | 'revoked';

const REPORT_SCOPES = ['journey_progress', 'tool_activity', 'application_progress'] as const;

beforeEach(() => {
  vi.stubEnv('ORGANIZATION_PROGRESS_ENABLED', 'true');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// Institutional progress is compact metrics only: no key of the report may name
// career content, however deeply nested.
const CONTENT_KEY =
  /^(cvText|cvContent|salary.*|notes?|evidence.*|answers?|feedback|jobDescription|coverLetter.*|resumeContent)$/i;

function contentKeys(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => contentKeys(item, `${path}[${index}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => [
    ...(CONTENT_KEY.test(key) ? [`${path}.${key}`] : []),
    ...contentKeys(child, `${path}.${key}`),
  ]);
}

async function seedTenant(t: ConvexTestHarness, suffix: string) {
  return t.run(async (ctx) => {
    const ownerId = await ctx.db.insert('users', {
      email: `owner.${suffix}@example.com`,
      createdAt: 1,
    });
    const organizationId = await ctx.db.insert('organizations', {
      name: `Organization ${suffix}`,
      slug: `organization-${suffix}`,
      status: 'active',
      ownerUserId: ownerId,
      createdBy: ownerId,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: `owner.${suffix}@example.com`,
      userId: ownerId,
      role: 'org_admin',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: 1,
      acceptedAt: 1,
      updatedAt: 1,
    });
    const cohortId = await ctx.db.insert('cohorts', {
      organizationId,
      name: `Cohort ${suffix}`,
      status: 'active',
      createdBy: ownerId,
      createdAt: 2,
      updatedAt: 2,
    });
    return { ownerId, organizationId, cohortId };
  });
}

async function seedStudent(
  t: ConvexTestHarness,
  tenant: Awaited<ReturnType<typeof seedTenant>>,
  suffix: string,
  options: {
    cohortId?: Id<'cohorts'>;
    enrollmentStatus?: 'active' | 'completed';
  } = {},
) {
  return t.run(async (ctx) => {
    const email = `student.${suffix}@example.com`;
    const userId = await ctx.db.insert('users', { email, createdAt: 10 });
    const membershipId = await ctx.db.insert('organizationMemberships', {
      organizationId: tenant.organizationId,
      email,
      userId,
      role: 'student',
      status: 'active',
      invitedBy: tenant.ownerId,
      invitedAt: 10,
      acceptedAt: 11,
      updatedAt: 11,
    });
    const cohortId = options.cohortId ?? tenant.cohortId;
    const enrollmentId = await ctx.db.insert('cohortEnrollments', {
      organizationId: tenant.organizationId,
      cohortId,
      email,
      userId,
      status: options.enrollmentStatus ?? 'active',
      invitedBy: tenant.ownerId,
      invitedAt: 12,
      enrolledAt: 13,
      updatedAt: 13,
    });
    return { userId, membershipId, enrollmentId, email };
  });
}

async function seedCoordinator(
  t: ConvexTestHarness,
  tenant: Awaited<ReturnType<typeof seedTenant>>,
  suffix: string,
  status: MembershipStatus = 'active',
) {
  return t.run(async (ctx) => {
    const email = `coordinator.${suffix}@example.com`;
    const userId = await ctx.db.insert('users', { email, createdAt: 20 });
    const membershipId = await ctx.db.insert('organizationMemberships', {
      organizationId: tenant.organizationId,
      email,
      userId,
      role: 'coordinator',
      status,
      invitedBy: tenant.ownerId,
      invitedAt: 20,
      acceptedAt: 21,
      updatedAt: 21,
    });
    return { userId, membershipId };
  });
}

async function seedPrivateProgress(t: ConvexTestHarness, userId: Id<'users'>) {
  await t.run(async (ctx) => {
    await ctx.db.insert('userProfiles', {
      userId,
      summary: 'sensitive profile summary',
      rawResponses: [{ question: 'Hidden?', response: 'Secret answer', responseMethod: 'text' }],
      createdAt: 100,
      updatedAt: 150,
    });
    await ctx.db.insert('cvRoasts', {
      userId,
      cvContent: 'sensitive cv content',
      brutalityLevel: 'honest',
      analysis: {
        atsScore: { score: 80, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
        overallScore: 82,
        percentile: 'top 20%',
        sixSecondVerdict: 'secret verdict',
        sections: [],
        hardTruths: [],
        quickWins: [],
        recruiterPerspective: 'secret recruiter notes',
      },
      createdAt: 200,
    });
    await ctx.db.insert('jobApplications', {
      userId,
      company: 'Sensitive company',
      role: 'Engineer',
      notes: 'sensitive application note',
      status: 'interviewing',
      createdAt: 210,
      updatedAt: 220,
    });
  });
}

function grantReportConsent(
  t: ConvexTestHarness,
  studentUserId: Id<'users'>,
  organizationId: Id<'organizations'>,
  scopes: readonly string[] = REPORT_SCOPES,
) {
  return asUser(t, studentUserId).mutation(api.organizationProgress.grant, {
    organizationId,
    scopes: [...scopes] as never,
  });
}

function listReadAudits(t: ConvexTestHarness) {
  return t.run((ctx) => ctx.db.query('organizationProgressReadAudit').collect());
}

function insertDuplicateMembership(
  t: ConvexTestHarness,
  tenant: Awaited<ReturnType<typeof seedTenant>>,
  member: { userId: Id<'users'>; email: string; role: 'org_admin' | 'student' },
) {
  return t.run((ctx) =>
    ctx.db.insert('organizationMemberships', {
      organizationId: tenant.organizationId,
      email: member.email,
      userId: member.userId,
      role: member.role,
      status: 'active',
      invitedBy: tenant.ownerId,
      invitedAt: 40,
      acceptedAt: 41,
      updatedAt: 41,
    }),
  );
}

function insertDuplicateEnrollment(
  t: ConvexTestHarness,
  tenant: Awaited<ReturnType<typeof seedTenant>>,
  student: { userId: Id<'users'>; email: string },
) {
  return t.run((ctx) =>
    ctx.db.insert('cohortEnrollments', {
      organizationId: tenant.organizationId,
      cohortId: tenant.cohortId,
      email: student.email,
      userId: student.userId,
      status: 'active',
      invitedBy: tenant.ownerId,
      invitedAt: 42,
      enrolledAt: 43,
      updatedAt: 43,
    }),
  );
}

describe('cohorts.getProgressReport', () => {
  it('blocks direct cohort reads and final release while the server feature is disabled', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'feature-disabled');
    const student = await seedStudent(t, tenant, 'feature-disabled');

    vi.stubEnv('ORGANIZATION_PROGRESS_ENABLED', 'false');

    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow(/Organization progress sharing is disabled/);
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'org_admin',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/Organization progress sharing is disabled/);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('fails the whole read on duplicate caller memberships during initial and final authorization', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'duplicate-caller-membership');
    const student = await seedStudent(t, tenant, 'duplicate-caller-membership');
    const member = {
      userId: tenant.ownerId,
      email: 'owner.duplicate-caller-membership@example.com',
      role: 'org_admin' as const,
    };

    const initialDuplicateId = await insertDuplicateMembership(t, tenant, member);
    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
    ).rejects.toThrow(/Not authorized for this cohort/);
    await t.run((ctx) => ctx.db.delete(initialDuplicateId));

    await insertDuplicateMembership(t, tenant, member);
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'org_admin',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/Not authorized for this cohort/);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('fails the whole read on duplicate student memberships during initial and final authorization', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'duplicate-student-membership');
    const student = await seedStudent(t, tenant, 'duplicate-student-membership');
    const member = { userId: student.userId, email: student.email, role: 'student' as const };

    const initialDuplicateId = await insertDuplicateMembership(t, tenant, member);
    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
    ).rejects.toThrow(/Ambiguous student membership state/);
    await t.run((ctx) => ctx.db.delete(initialDuplicateId));

    await insertDuplicateMembership(t, tenant, member);
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'org_admin',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/Student membership changed during read/);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('fails the whole read on duplicate cohort enrollments during initial and final authorization', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'duplicate-cohort-enrollment');
    const student = await seedStudent(t, tenant, 'duplicate-cohort-enrollment');

    const initialDuplicateId = await insertDuplicateEnrollment(t, tenant, student);
    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
    ).rejects.toThrow(/Ambiguous cohort enrollment state/);
    await t.run((ctx) => ctx.db.delete(initialDuplicateId));

    await insertDuplicateEnrollment(t, tenant, student);
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'org_admin',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/Cohort enrollment changed during read/);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('lets an org_admin read student progress without consent, declares the role exemption, and audits the read', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'org-admin-exempt');
    const student = await seedStudent(t, tenant, 'exempt');
    await seedPrivateProgress(t, student.userId);

    const report = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      limit: 10,
      filters: { inactiveBefore: 250 },
    });

    expect(report).toMatchObject({
      scope: {
        organizationId: tenant.organizationId,
        cohortId: tenant.cohortId,
        role: 'org_admin',
      },
      access: {
        readerRole: 'org_admin',
        consentPolicy: 'org_admin_role_exempt',
        progressVisibility: 'full',
        metricScope: 'account_lifetime',
        readAudit: 'recorded',
        auditedStudentReads: 1,
      },
      page: { scannedCount: 1, eligibleCount: 1, returnedCount: 1, isDone: true },
      exclusions: {
        unlinkedEnrollments: 0,
        inactiveStudentMemberships: 0,
        missingUsers: 0,
        consentRequired: 0,
        consentIneligible: 0,
      },
      dataCompleteness: {
        cohortPage: 'complete',
        scannedStudentMetrics: 'complete',
        returnedStudentMetrics: 'complete',
      },
    });
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      userId: student.userId,
      email: student.email,
      onboardingStatus: 'completed',
      activationStatus: 'activated',
      cv: { count: 1 },
      applications: { total: 1, interviewing: 1 },
      enrollmentStatus: 'active',
    });
    // Compact metrics only: never CV text, answers, companies, notes, scores.
    expect(JSON.stringify(report)).not.toMatch(/sensitive|secret/i);
    expect(contentKeys(report)).toEqual([]);

    const audits = await listReadAudits(t);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      organizationId: tenant.organizationId,
      cohortId: tenant.cohortId,
      studentUserId: student.userId,
      readerUserId: tenant.ownerId,
      readerRole: 'org_admin',
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes: [...REPORT_SCOPES],
    });
  });

  it('applies filters before final authorization and audits only returned students', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'filtered-audit');
    const truncated = await seedStudent(t, tenant, 'filtered-truncated');
    const needsAttention = await seedStudent(t, tenant, 'filtered-needs-attention');
    await seedPrivateProgress(t, truncated.userId);
    await t.run(async (ctx) => {
      for (let index = 0; index < 8; index++) {
        await ctx.db.insert('jobApplications', {
          userId: truncated.userId,
          company: `Private company ${index}`,
          role: 'Engineer',
          status: 'applied',
          createdAt: 300 + index,
          updatedAt: 300 + index,
        });
      }
    });

    const report = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      filters: { attention: 'unknown' },
    });

    expect(report.page).toMatchObject({ scannedCount: 2, eligibleCount: 2, returnedCount: 1 });
    expect(report.rows.map((row) => row.userId)).toEqual([truncated.userId]);
    expect(report.rows.some((row) => row.userId === needsAttention.userId)).toBe(false);
    expect(report.access).toMatchObject({ readAudit: 'recorded', auditedStudentReads: 1 });
    const audits = await listReadAudits(t);
    expect(audits).toHaveLength(1);
    expect(audits[0].studentUserId).toBe(truncated.userId);
  });

  it('writes no audit when report filters release zero rows', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'filtered-empty');
    const student = await seedStudent(t, tenant, 'filtered-empty');
    await seedPrivateProgress(t, student.userId);

    const report = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      filters: { dataCompleteness: 'truncated' },
    });

    expect(report.rows).toEqual([]);
    expect(report.page).toMatchObject({ scannedCount: 1, eligibleCount: 1, returnedCount: 0 });
    expect(report.access).toMatchObject({ readAudit: 'no_progress_read', auditedStudentReads: 0 });
    expect(report.readCeiling).toMatchObject({ progressStudents: 1, maxFinalizeDocuments: 0 });
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('withholds every row from a coordinator without consent, with honest counts and no audit entry', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'coordinator-no-consent');
    const coordinator = await seedCoordinator(t, tenant, 'no-consent');
    const student = await seedStudent(t, tenant, 'no-consent');
    await seedPrivateProgress(t, student.userId);

    const report = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });

    expect(report).toMatchObject({
      scope: { role: 'coordinator' },
      access: {
        readerRole: 'coordinator',
        consentPolicy: 'coordinator_consent_required',
        progressVisibility: 'none',
        readAudit: 'no_progress_read',
        auditedStudentReads: 0,
      },
      page: { scannedCount: 1, eligibleCount: 1, returnedCount: 0 },
      exclusions: { consentRequired: 1, consentIneligible: 0 },
      dataCompleteness: {
        scannedStudentMetrics: 'withheld',
        returnedStudentMetrics: 'withheld',
      },
      readCeiling: { progressStudents: 0, maxProgressDocuments: 0, maxFinalizeDocuments: 0 },
      rows: [],
    });
    expect(JSON.stringify(report)).not.toMatch(/sensitive|secret/i);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('fails the whole coordinator report closed when current consent is duplicated', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'duplicate-consent');
    const coordinator = await seedCoordinator(t, tenant, 'duplicate-consent');
    const student = await seedStudent(t, tenant, 'duplicate-consent');
    await t.run(async (ctx) => {
      for (const grantedAt of [100, 101]) {
        await ctx.db.insert('organizationProgressConsents', {
          userId: student.userId,
          organizationId: tenant.organizationId,
          policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
          scopes: [...REPORT_SCOPES],
          status: 'granted',
          grantedAt,
          createdAt: grantedAt,
          updatedAt: grantedAt,
        });
      }
    });

    await expect(
      asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow(/Ambiguous organization progress consent state/);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('shows a coordinator exactly the students with effective consent and audits only those reads', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'coordinator-mixed');
    const coordinator = await seedCoordinator(t, tenant, 'mixed');
    const consented = await seedStudent(t, tenant, 'mixed-consented');
    const withheld = await seedStudent(t, tenant, 'mixed-withheld');
    await seedPrivateProgress(t, consented.userId);
    await seedPrivateProgress(t, withheld.userId);
    await grantReportConsent(t, consented.userId, tenant.organizationId);

    const report = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });

    expect(report.access).toMatchObject({
      consentPolicy: 'coordinator_consent_required',
      progressVisibility: 'partial',
      auditedStudentReads: 1,
      readAudit: 'recorded',
    });
    expect(report.page).toMatchObject({ eligibleCount: 2, returnedCount: 1 });
    expect(report.exclusions).toMatchObject({ consentRequired: 1, consentIneligible: 0 });
    expect(report.dataCompleteness.scannedStudentMetrics).toBe('withheld');
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].userId).toBe(consented.userId);
    expect(JSON.stringify(report)).not.toContain(withheld.email);

    const audits = await listReadAudits(t);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      studentUserId: consented.userId,
      readerUserId: coordinator.userId,
      readerRole: 'coordinator',
    });
  });

  it('does not authorize a coordinator through a consent that misses a report scope', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'partial-scope');
    const coordinator = await seedCoordinator(t, tenant, 'partial-scope');
    const student = await seedStudent(t, tenant, 'partial-scope');
    await grantReportConsent(t, student.userId, tenant.organizationId, ['journey_progress']);

    const report = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });

    expect(report.rows).toEqual([]);
    expect(report.exclusions.consentRequired).toBe(1);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('stops coordinator access after revoke and after revoke-all', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'revocation');
    const coordinator = await seedCoordinator(t, tenant, 'revocation');
    const student = await seedStudent(t, tenant, 'revocation');
    await grantReportConsent(t, student.userId, tenant.organizationId);

    const before = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });
    expect(before.rows).toHaveLength(1);

    await asUser(t, student.userId).mutation(api.organizationProgress.revoke, {
      organizationId: tenant.organizationId,
    });
    const afterRevoke = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });
    expect(afterRevoke.rows).toEqual([]);
    expect(afterRevoke.exclusions.consentRequired).toBe(1);

    await grantReportConsent(t, student.userId, tenant.organizationId);
    await asUser(t, student.userId).mutation(api.organizationProgress.revokeAll, {});
    const afterRevokeAll = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });
    expect(afterRevokeAll.rows).toEqual([]);

    // Only the single successful read was audited.
    expect(await listReadAudits(t)).toHaveLength(1);
  });

  it('discards the result and writes no audit when consent is revoked mid-read', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'mid-read');
    const coordinator = await seedCoordinator(t, tenant, 'mid-read');
    const student = await seedStudent(t, tenant, 'mid-read');
    await grantReportConsent(t, student.userId, tenant.organizationId);

    // Simulate a revocation committed between the authorizing scope query and
    // the finalize mutation of an in-flight read.
    await asUser(t, student.userId).mutation(api.organizationProgress.revoke, {
      organizationId: tenant.organizationId,
    });
    await expect(
      asUser(t, coordinator.userId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'coordinator',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/consent revoked during read/i);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('discards the result when the reader role or the student membership changed mid-read', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'mid-read-changes');
    const coordinator = await seedCoordinator(t, tenant, 'mid-read-changes');
    const student = await seedStudent(t, tenant, 'mid-read-changes');
    await grantReportConsent(t, student.userId, tenant.organizationId);

    await expect(
      asUser(t, coordinator.userId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'org_admin',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/role changed during read/i);

    await t.run((ctx) => ctx.db.patch(student.membershipId, { status: 'suspended' }));
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.finalizeCohortProgressReport, {
        cohortId: tenant.cohortId,
        readerRole: 'org_admin',
        enrollmentStatus: 'active',
        studentUserIds: [student.userId],
      }),
    ).rejects.toThrow(/membership changed during read/i);
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('keeps coordinator progress structural on completed-enrollment pages while org_admin still reads them', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'completed-page');
    const coordinator = await seedCoordinator(t, tenant, 'completed-page');
    const student = await seedStudent(t, tenant, 'completed-page', { enrollmentStatus: 'completed' });
    await seedPrivateProgress(t, student.userId);
    // A consent granted while the enrollment was active must not extend
    // coordinator reads beyond the reviewed active-enrollment contract.
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert('organizationProgressConsents', {
        userId: student.userId,
        organizationId: tenant.organizationId,
        policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
        scopes: [...REPORT_SCOPES],
        status: 'granted',
        grantedAt: now,
        createdAt: now,
        updatedAt: now,
      });
    });

    const coordinatorReport = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      filters: { enrollmentStatus: 'completed' },
    });
    expect(coordinatorReport.rows).toEqual([]);
    expect(coordinatorReport.exclusions).toMatchObject({ consentRequired: 0, consentIneligible: 1 });
    expect(coordinatorReport.access.progressVisibility).toBe('none');

    const adminReport = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      filters: { enrollmentStatus: 'completed' },
    });
    expect(adminReport.rows).toHaveLength(1);
    expect(adminReport.rows[0]).toMatchObject({ userId: student.userId, enrollmentStatus: 'completed' });
    expect(adminReport.access).toMatchObject({ consentPolicy: 'org_admin_role_exempt', auditedStudentReads: 1 });

    const audits = await listReadAudits(t);
    expect(audits).toHaveLength(1);
    expect(audits[0].readerRole).toBe('org_admin');
  });

  it('does not let a consent for another organization leak across tenants', async () => {
    const t = makeConvexTest();
    const tenantA = await seedTenant(t, 'consent-a');
    const tenantB = await seedTenant(t, 'consent-b');
    const coordinatorA = await seedCoordinator(t, tenantA, 'consent-a');
    const student = await seedStudent(t, tenantA, 'consent-cross');
    // Same account is also a consenting student of tenant B.
    await t.run(async (ctx) => {
      await ctx.db.insert('organizationMemberships', {
        organizationId: tenantB.organizationId,
        email: student.email,
        userId: student.userId,
        role: 'student',
        status: 'active',
        invitedBy: tenantB.ownerId,
        invitedAt: 10,
        acceptedAt: 11,
        updatedAt: 11,
      });
      await ctx.db.insert('cohortEnrollments', {
        organizationId: tenantB.organizationId,
        cohortId: tenantB.cohortId,
        email: student.email,
        userId: student.userId,
        status: 'active',
        invitedBy: tenantB.ownerId,
        invitedAt: 12,
        enrolledAt: 13,
        updatedAt: 13,
      });
    });
    await grantReportConsent(t, student.userId, tenantB.organizationId);

    const report = await asUser(t, coordinatorA.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenantA.cohortId,
    });
    expect(report.rows).toEqual([]);
    expect(report.exclusions.consentRequired).toBe(1);
  });

  it('rejects access to a cohort in another organization', async () => {
    const t = makeConvexTest();
    const tenantA = await seedTenant(t, 'foreign-a');
    const tenantB = await seedTenant(t, 'foreign-b');

    await expect(
      asUser(t, tenantA.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenantB.cohortId,
      }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('rejects unauthenticated and same-tenant student callers', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'student-caller');
    const student = await seedStudent(t, tenant, 'student-caller');

    await expect(
      t.action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow(/Not authenticated/);
    await expect(
      asUser(t, student.userId).action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow(/Insufficient organization role/);
  });

  it('rejects an archived organization for both institutional roles', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'archived');
    const coordinator = await seedCoordinator(t, tenant, 'archived');
    await t.run((ctx) => ctx.db.patch(tenant.organizationId, { status: 'archived' }));

    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
    ).rejects.toThrow(/archived/);
    await expect(
      asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
    ).rejects.toThrow(/archived/);
  });

  it('rejects client-injected user IDs, consent claims, and corrupted cross-tenant enrollment IDs', async () => {
    const t = makeConvexTest();
    const tenantA = await seedTenant(t, 'manipulated-a');
    const tenantB = await seedTenant(t, 'manipulated-b');
    const foreignStudent = await seedStudent(t, tenantB, 'manipulated-foreign');

    await expect(
      asUser(t, tenantA.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenantA.cohortId,
        userIds: [foreignStudent.userId],
      } as never),
    ).rejects.toThrow(/userIds|extra field/i);
    await expect(
      asUser(t, tenantA.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenantA.cohortId,
        consented: true,
      } as never),
    ).rejects.toThrow(/consented|extra field/i);

    await t.run((ctx) =>
      ctx.db.insert('cohortEnrollments', {
        organizationId: tenantB.organizationId,
        cohortId: tenantA.cohortId,
        email: foreignStudent.email,
        userId: foreignStudent.userId,
        status: 'active',
        invitedBy: tenantB.ownerId,
        invitedAt: 30,
        enrolledAt: 31,
        updatedAt: 31,
      }),
    );
    await expect(
      asUser(t, tenantA.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenantA.cohortId,
      }),
    ).rejects.toThrow(/cross-tenant/);
  });

  it.each(['suspended', 'revoked'] as const)('rejects a %s coordinator membership', async (status) => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, `coordinator-${status}`);
    const coordinator = await seedCoordinator(t, tenant, status, status);

    await expect(
      asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('scopes the enrollment page to the requested cohort and active student memberships', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'outside');
    await seedStudent(t, tenant, 'inside');
    const siblingCohortId = await t.run((ctx) =>
      ctx.db.insert('cohorts', {
        organizationId: tenant.organizationId,
        name: 'Sibling cohort',
        status: 'active',
        createdBy: tenant.ownerId,
        createdAt: 30,
        updatedAt: 30,
      }),
    );
    await seedStudent(t, tenant, 'sibling', { cohortId: siblingCohortId });
    const suspendedStudent = await seedStudent(t, tenant, 'suspended');
    await t.run((ctx) => ctx.db.patch(suspendedStudent.membershipId, { status: 'suspended' }));

    const report = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });

    expect(report.page).toMatchObject({ scannedCount: 2, eligibleCount: 1, returnedCount: 1 });
    expect(report.exclusions).toMatchObject({ inactiveStudentMemberships: 1, consentRequired: 0 });
    expect(report.rows.map((row) => row.email)).toEqual(['student.inside@example.com']);
  });

  it('accounts honestly for an enrollment pointing to a missing user', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'missing-user');
    const student = await seedStudent(t, tenant, 'missing-user');
    await t.run((ctx) => ctx.db.delete(student.userId));

    const report = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });

    expect(report.rows).toEqual([]);
    expect(report.exclusions).toMatchObject({ missingUsers: 1, consentRequired: 0 });
    expect(report.access.auditedStudentReads).toBe(0);
    expect(report.dataCompleteness).toMatchObject({
      scannedStudentMetrics: 'incomplete',
      returnedStudentMetrics: 'empty',
    });
    expect(await listReadAudits(t)).toEqual([]);
  });

  it('reports an empty cohort page honestly instead of pretending metrics exist', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'empty');

    const report = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
    });

    expect(report.page).toMatchObject({ scannedCount: 0, eligibleCount: 0, returnedCount: 0, isDone: true });
    expect(report.exclusions.consentRequired).toBe(0);
    expect(report.dataCompleteness).toMatchObject({
      cohortPage: 'complete',
      returnedStudentMetrics: 'empty',
    });
    expect(report.rows).toEqual([]);
  });

  it.each([0, -1, 1.5, 26])('rejects invalid page limit %s', async (limit) => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, `invalid-limit-${String(limit).replace('.', '-')}`);

    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
        limit,
      }),
    ).rejects.toThrow(/between 1 and 25/);
  });

  it('rejects a negative inactivity threshold', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'invalid-inactive-before');

    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
        cohortId: tenant.cohortId,
        filters: { inactiveBefore: -1 },
      }),
    ).rejects.toThrow(/non-negative timestamp/);
  });

  it('atomically allows only six concurrent requests for one reader and cohort', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 31, 12, 0, 0));
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'rate-limit-occ');

    const attempts = await Promise.all(
      Array.from({ length: 7 }, () =>
        asUser(t, tenant.ownerId).mutation(internal.cohorts.checkCohortProgressReportRateLimit, {
          cohortId: tenant.cohortId,
        }),
      ),
    );

    expect(attempts.filter((attempt) => attempt.allowed)).toHaveLength(6);
    expect(attempts.filter((attempt) => !attempt.allowed)).toHaveLength(1);
  });

  it('isolates cohort report windows by reader and cohort and resets after one minute', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 31, 12, 0, 0));
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'rate-limit-isolation');
    const coordinator = await seedCoordinator(t, tenant, 'rate-limit-isolation');
    const siblingCohortId = await t.run((ctx) =>
      ctx.db.insert('cohorts', {
        organizationId: tenant.organizationId,
        name: 'Rate limit sibling',
        status: 'active',
        createdBy: tenant.ownerId,
        createdAt: 50,
        updatedAt: 50,
      }),
    );

    for (let attempt = 0; attempt < 6; attempt++) {
      const result = await asUser(t, tenant.ownerId).mutation(internal.cohorts.checkCohortProgressReportRateLimit, {
        cohortId: tenant.cohortId,
      });
      expect(result.allowed).toBe(true);
    }
    const denied = await asUser(t, tenant.ownerId).mutation(internal.cohorts.checkCohortProgressReportRateLimit, {
      cohortId: tenant.cohortId,
    });
    expect(denied.allowed).toBe(false);

    await expect(
      asUser(t, coordinator.userId).mutation(internal.cohorts.checkCohortProgressReportRateLimit, {
        cohortId: tenant.cohortId,
      }),
    ).resolves.toMatchObject({ allowed: true, remaining: 5 });
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.checkCohortProgressReportRateLimit, {
        cohortId: siblingCohortId,
      }),
    ).resolves.toMatchObject({ allowed: true, remaining: 5 });

    vi.advanceTimersByTime(60 * 1000 + 1);
    await expect(
      asUser(t, tenant.ownerId).mutation(internal.cohorts.checkCohortProgressReportRateLimit, {
        cohortId: tenant.cohortId,
      }),
    ).resolves.toMatchObject({ allowed: true, remaining: 5 });
  });

  it('denies a seventh report before expensive reads and writes no audit for the denied call', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'rate-limit-no-audit');
    await seedStudent(t, tenant, 'rate-limit-no-audit');

    for (let attempt = 0; attempt < 6; attempt++) {
      await expect(
        asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
      ).resolves.toMatchObject({ access: { auditedStudentReads: 1 } });
    }
    expect(await listReadAudits(t)).toHaveLength(6);

    await expect(
      asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, { cohortId: tenant.cohortId }),
    ).rejects.toThrow(/rate limit exceeded/i);
    expect(await listReadAudits(t)).toHaveLength(6);
  });

  it('returns cursors and publishes a page-specific read ceiling including consent and finalize costs', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'pagination');
    await seedStudent(t, tenant, 'page-1');
    await seedStudent(t, tenant, 'page-2');
    await seedStudent(t, tenant, 'page-3');

    const firstPage = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      limit: 2,
    });
    expect(firstPage.page).toMatchObject({
      limit: 2,
      filtering: 'post_scan',
      scannedCount: 2,
      eligibleCount: 2,
      returnedCount: 2,
      isDone: false,
    });
    expect(firstPage.readCeiling).toEqual({
      maxStudentsPerPage: 25,
      maxEnrollmentRowsRead: 3,
      maxEnrollmentPageBytes: 262_144,
      activityDocumentsPerSource: 9,
      progressDocumentsPerStudent: 65,
      consentDocumentsPerStudent: 0,
      finalizeDocumentsPerStudent: 4,
      progressStudents: 2,
      queryTransactions: 19,
      maxScopeDocuments: 13,
      maxProgressDocuments: 130,
      maxFinalizeDocuments: 12,
      maxDocuments: 155,
    });

    const secondPage = await asUser(t, tenant.ownerId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      cursor: firstPage.page.continueCursor,
      limit: 2,
    });
    expect(secondPage.page).toMatchObject({ scannedCount: 1, eligibleCount: 1, returnedCount: 1, isDone: true });
    // Every read on both pages was audited.
    expect(await listReadAudits(t)).toHaveLength(3);
  });

  it('publishes coordinator consent costs in the read ceiling', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'coordinator-ceiling');
    const coordinator = await seedCoordinator(t, tenant, 'ceiling');
    const student = await seedStudent(t, tenant, 'ceiling');
    await grantReportConsent(t, student.userId, tenant.organizationId);

    const report = await asUser(t, coordinator.userId).action(api.cohorts.getProgressReport, {
      cohortId: tenant.cohortId,
      limit: 5,
    });
    expect(report.readCeiling).toEqual({
      maxStudentsPerPage: 25,
      maxEnrollmentRowsRead: 6,
      maxEnrollmentPageBytes: 262_144,
      activityDocumentsPerSource: 9,
      progressDocumentsPerStudent: 65,
      consentDocumentsPerStudent: 3,
      finalizeDocumentsPerStudent: 7,
      progressStudents: 1,
      queryTransactions: 11,
      maxScopeDocuments: 17,
      maxProgressDocuments: 65,
      maxFinalizeDocuments: 11,
      maxDocuments: 93,
    });
    expect(report.rows).toHaveLength(1);
  });
});

describe('getStudentAttention', () => {
  const baseRow: StudentProgressReportRow = {
    userId: 'user-1' as Id<'users'>,
    email: 'student@example.com',
    accountCreatedAt: 1,
    activationStatus: 'activated',
    activatedAt: 100,
    lastActivityAt: 200,
    onboardingStatus: 'completed',
    cv: { count: 1, latestAt: 150 },
    linkedin: { count: 1, latestAt: 160 },
    applications: { total: 2, active: 2, applied: 1, interviewing: 1, offers: 0, closed: 0 },
    preparation: { jobsWithPreparation: 2, fullyPreparedJobs: 1, maxCompletedSteps: 5 },
    dataCompleteness: 'complete',
    nextStep: 'continue_applications',
  };

  it('marks truncated rows unknown instead of inventing a definitive signal', () => {
    expect(getStudentAttention({ ...baseRow, dataCompleteness: 'truncated' }, null)).toEqual({
      status: 'unknown',
      reasons: ['incomplete_data'],
    });
  });

  it('flags pending next steps and inactivity as attention reasons', () => {
    expect(getStudentAttention({ ...baseRow, nextStep: 'review_linkedin' }, 250)).toEqual({
      status: 'needs_attention',
      reasons: ['review_linkedin', 'inactive'],
    });
    expect(getStudentAttention({ ...baseRow, lastActivityAt: null }, 250)).toEqual({
      status: 'needs_attention',
      reasons: ['inactive'],
    });
  });

  it('reports on-track students without reasons', () => {
    expect(getStudentAttention(baseRow, 100)).toEqual({ status: 'on_track', reasons: [] });
  });
});
