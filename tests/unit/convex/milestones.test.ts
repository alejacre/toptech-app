// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';
import { seedOrganization } from './b2b-test-helpers';

async function seedUser(t: ConvexTestHarness, email: string): Promise<Id<'users'>> {
  return t.run((ctx) => ctx.db.insert('users', { email, name: email, createdAt: Date.now() }));
}

async function inviteAndAccept(
  t: ConvexTestHarness,
  ownerId: Id<'users'>,
  organizationId: Id<'organizations'>,
  invitedId: Id<'users'>,
  email: string,
  role: 'coordinator' | 'student',
) {
  const membershipId = await asUser(t, ownerId).mutation(api.organizationMemberships.invite, {
    organizationId,
    email,
    role,
  });
  await asUser(t, invitedId).mutation(api.organizationMemberships.acceptInvitation, { membershipId });
}

async function createProgram(
  t: ConvexTestHarness,
  suffix: string,
  existingStudent?: { id: Id<'users'>; email: string },
) {
  const ownerId = await seedUser(t, `owner.${suffix}@example.com`);
  const coordinatorId = await seedUser(t, `coordinator.${suffix}@example.com`);
  const studentId = existingStudent?.id ?? (await seedUser(t, `student.${suffix}@example.com`));
  const studentEmail = existingStudent?.email ?? `student.${suffix}@example.com`;
  const organizationId = await seedOrganization(t, ownerId, {
    name: `Program ${suffix}`,
    slug: `program-${suffix}`,
  });
  await inviteAndAccept(t, ownerId, organizationId, coordinatorId, `coordinator.${suffix}@example.com`, 'coordinator');
  await inviteAndAccept(t, ownerId, organizationId, studentId, studentEmail, 'student');
  const cohortId = await asUser(t, ownerId).mutation(api.cohorts.create, {
    organizationId,
    name: `Cohort ${suffix}`,
  });
  const enrollmentId = await asUser(t, ownerId).mutation(api.cohortEnrollments.inviteStudent, {
    cohortId,
    email: studentEmail,
  });
  return { ownerId, coordinatorId, studentId, organizationId, cohortId, enrollmentId };
}

describe('configurable milestones', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires authentication and keeps the two personal milestones as the fallback', async () => {
    const t = makeConvexTest();
    await expect(t.query(api.milestones.getMyProgress, {})).rejects.toThrow('Not authenticated');
    await expect(t.mutation(api.milestones.updateMine, { key: 'cv_updated', status: 'in_progress' })).rejects.toThrow(
      'Not authenticated',
    );

    const studentId = await seedUser(t, 'fallback@example.com');
    const progress = await asUser(t, studentId).query(api.milestones.getMyProgress, {});
    expect(progress).toMatchObject({
      completedCount: 0,
      waivedCount: 0,
      resolvedCount: 0,
      totalCount: 2,
      requiredCount: 2,
      progressPercent: 0,
    });
    expect(progress.milestones).toMatchObject([
      { id: 'personal:cv_updated', key: 'cv_updated', type: 'cv', status: 'available', scope: 'personal' },
      {
        id: 'personal:linkedin_updated',
        key: 'linkedin_updated',
        type: 'linkedin',
        status: 'available',
        scope: 'personal',
      },
    ]);
  });

  it('isolates personal progress by owner', async () => {
    const t = makeConvexTest();
    const firstId = await seedUser(t, 'first@example.com');
    const secondId = await seedUser(t, 'second@example.com');
    await asUser(t, firstId).mutation(api.milestones.updateMine, {
      key: 'cv_updated',
      status: 'completed',
      evidenceNote: 'Updated for current applications',
    });

    const firstProgress = await asUser(t, firstId).query(api.milestones.getMyProgress, {});
    const secondProgress = await asUser(t, secondId).query(api.milestones.getMyProgress, {});
    expect(firstProgress.completedCount).toBe(1);
    expect(firstProgress.progressPercent).toBe(50);
    expect(secondProgress.completedCount).toBe(0);
    expect(secondProgress.milestones.every((milestone) => milestone.status === 'available')).toBe(true);
  });

  it('does not treat starting as completion when historical CV results have not been migrated', async () => {
    const t = makeConvexTest();
    const studentId = await seedUser(t, 'historical-cv@example.com');
    await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId: studentId,
        cvContent: 'Previously analyzed CV',
        brutalityLevel: 'balanced',
        analysis: {
          atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 70,
          percentile: 'top 30%',
          sixSecondVerdict: 'Solid',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'Relevant',
        },
        createdAt: Date.now(),
      }),
    );

    await asUser(t, studentId).mutation(api.milestones.updateMine, {
      key: 'cv_updated',
      status: 'in_progress',
    });

    const progress = await asUser(t, studentId).query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.key === 'cv_updated')).toMatchObject({
      status: 'in_progress',
      source: 'manual',
      persisted: true,
    });
  });

  it('backfills historical feature use before interaction and preserves the first result timestamp', async () => {
    const t = makeConvexTest();
    const now = vi.spyOn(Date, 'now').mockReturnValue(500);
    const studentId = await seedUser(t, 'backfill-cv@example.com');
    await t.run(async (ctx) => {
      for (const createdAt of [200, 100]) {
        await ctx.db.insert('cvRoasts', {
          userId: studentId,
          cvContent: `Historical CV ${createdAt}`,
          brutalityLevel: 'balanced',
          analysis: {
            atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
            overallScore: 70,
            percentile: 'top 30%',
            sixSecondVerdict: 'Solid',
            sections: [],
            hardTruths: [],
            quickWins: [],
            recruiterPerspective: 'Relevant',
          },
          createdAt,
        });
      }
    });

    const dryRun = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      dryRun: true,
    });
    expect(dryRun).toMatchObject({
      dryRun: true,
      scannedResults: 2,
      distinctUsers: 1,
      eligible: 1,
      completed: 0,
      alreadyCompleted: 0,
      skipped: 0,
      missingUsers: 0,
    });
    expect((await asUser(t, studentId).query(api.milestones.getMyProgress, {})).completedCount).toBe(0);

    const migrated = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      dryRun: false,
    });
    expect(migrated).toMatchObject({
      dryRun: false,
      eligible: 1,
      completed: 1,
      alreadyCompleted: 0,
    });

    const state = await t.run(async (ctx) => ({
      milestones: await ctx.db
        .query('userMilestones')
        .withIndex('by_user', (q) => q.eq('userId', studentId))
        .collect(),
      audits: await ctx.db.query('milestoneAuditEvents').collect(),
    }));
    expect(state.milestones).toMatchObject([
      {
        key: 'cv_updated',
        type: 'cv',
        status: 'completed',
        source: 'migration',
        startedAt: 100,
        completedAt: 100,
        updatedAt: 500,
      },
    ]);
    expect(state.audits).toMatchObject([
      {
        userId: studentId,
        event: 'created',
        fromStatus: 'available',
        toStatus: 'completed',
        source: 'migration',
        at: 500,
      },
    ]);

    const retry = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      dryRun: false,
    });
    expect(retry).toMatchObject({
      eligible: 0,
      completed: 0,
      alreadyCompleted: 1,
    });
    expect(
      await t.run(async (ctx) => ({
        milestoneCount: (await ctx.db.query('userMilestones').collect()).length,
        auditCount: (await ctx.db.query('milestoneAuditEvents').collect()).length,
      })),
    ).toEqual({ milestoneCount: 1, auditCount: 1 });
    now.mockRestore();
  });

  it('backdates an in-progress milestone to the first historical result', async () => {
    const t = makeConvexTest();
    const now = vi.spyOn(Date, 'now').mockReturnValue(500);
    const studentId = await seedUser(t, 'backfill-in-progress@example.com');
    await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId: studentId,
        cvContent: 'Historical CV',
        brutalityLevel: 'balanced',
        analysis: {
          atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 70,
          percentile: 'top 30%',
          sixSecondVerdict: 'Solid',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'Relevant',
        },
        createdAt: 100,
      }),
    );
    await asUser(t, studentId).mutation(api.milestones.updateMine, {
      key: 'cv_updated',
      status: 'in_progress',
    });

    now.mockReturnValue(600);
    const result = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      dryRun: false,
    });
    expect(result).toMatchObject({ eligible: 1, completed: 1 });
    expect(
      await t.run(async (ctx) =>
        ctx.db
          .query('userMilestones')
          .withIndex('by_user_key', (q) => q.eq('userId', studentId).eq('key', 'cv_updated'))
          .first(),
      ),
    ).toMatchObject({
      status: 'completed',
      source: 'migration',
      startedAt: 100,
      completedAt: 100,
      updatedAt: 600,
    });
    now.mockRestore();
  });

  it('backfills result tables page by page', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let index = 0; index < 26; index++) {
        const userId = await ctx.db.insert('users', {
          email: `backfill-page-${index}@example.com`,
          createdAt: index,
        });
        await ctx.db.insert('cvRoasts', {
          userId,
          cvContent: `Historical CV ${index}`,
          brutalityLevel: 'balanced',
          analysis: {
            atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
            overallScore: 70,
            percentile: 'top 30%',
            sixSecondVerdict: 'Solid',
            sections: [],
            hardTruths: [],
            quickWins: [],
            recruiterPerspective: 'Relevant',
          },
          createdAt: index,
        });
      }
    });

    const firstPage = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      dryRun: false,
    });
    expect(firstPage).toMatchObject({
      isDone: false,
      scannedResults: 25,
      distinctUsers: 25,
      eligible: 25,
      completed: 25,
    });

    const secondPage = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      cursor: firstPage.continueCursor,
      dryRun: false,
    });
    expect(secondPage).toMatchObject({
      isDone: true,
      scannedResults: 1,
      distinctUsers: 1,
      eligible: 1,
      completed: 1,
    });
    expect(
      await t.run(async (ctx) => ({
        milestoneCount: (await ctx.db.query('userMilestones').collect()).length,
        auditCount: (await ctx.db.query('milestoneAuditEvents').collect()).length,
      })),
    ).toEqual({ milestoneCount: 26, auditCount: 26 });
  });

  it('does not backfill a waived program milestone', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'backfill-waived');
    const templateId = await asUser(t, program.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      templateKey: 'cv',
      title: 'CV reviewed',
      type: 'cv',
      required: true,
      sortOrder: 10,
    });
    await asUser(t, program.ownerId).mutation(api.milestones.setWaiverForEnrollment, {
      templateId,
      enrollmentId: program.enrollmentId,
      status: 'waived',
      reason: 'Not required',
    });
    await t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId: program.studentId,
        cvContent: 'Historical CV',
        brutalityLevel: 'balanced',
        analysis: {
          atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 70,
          percentile: 'top 30%',
          sixSecondVerdict: 'Solid',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'Relevant',
        },
        createdAt: 100,
      }),
    );

    const result = await t.mutation(internal.milestones.backfillFeatureMilestones, {
      type: 'cv',
      dryRun: false,
    });
    expect(result).toMatchObject({
      eligible: 0,
      completed: 0,
      skipped: 1,
    });
    expect(
      (await asUser(t, program.studentId).query(api.milestones.getMyProgress, {})).milestones.find(
        (milestone) => milestone.templateId === templateId,
      ),
    ).toMatchObject({ status: 'waived' });
  });

  it('preserves legacy rows and adopts one into the first applicable template without rewriting it on retries', async () => {
    const t = makeConvexTest();
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    const studentId = await seedUser(t, 'legacy.student@example.com');
    const student = asUser(t, studentId);
    const legacyId = await t.run((ctx) =>
      ctx.db.insert('userMilestones', {
        userId: studentId,
        key: 'cv_updated',
        status: 'completed',
        source: 'manual',
        evidenceNote: 'Legacy CV evidence',
        startedAt: 100,
        completedAt: 100,
        createdAt: 100,
        updatedAt: 100,
      }),
    );
    const program = await createProgram(t, 'legacy', {
      id: studentId,
      email: 'legacy.student@example.com',
    });
    now.mockReturnValue(150);
    const templateId = await asUser(t, program.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      templateKey: 'cv',
      title: 'Updated CV',
      type: 'cv',
      required: true,
      sortOrder: 10,
    });

    let progress = await student.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.templateId === templateId)).toMatchObject({
      status: 'completed',
      evidenceNote: 'Legacy CV evidence',
      completedAt: 100,
      migratedFromLegacy: true,
    });

    now.mockReturnValue(200);
    const migratedId = await student.mutation(api.milestones.updateMine, {
      templateId,
      status: 'completed',
    });
    now.mockReturnValue(300);
    const retriedId = await student.mutation(api.milestones.updateMine, {
      templateId,
      status: 'completed',
    });
    expect(retriedId).toBe(migratedId);

    const stored = await t.run(async (ctx) => ({
      legacy: await ctx.db.get(legacyId),
      migrated: await ctx.db.get(migratedId),
      audit: await ctx.db
        .query('milestoneAuditEvents')
        .withIndex('by_user_milestone', (q) => q.eq('userMilestoneId', migratedId))
        .collect(),
    }));
    expect(stored.legacy).toMatchObject({ updatedAt: 100 });
    expect(stored.legacy?.templateId).toBeUndefined();
    expect(stored.migrated).toMatchObject({
      templateId,
      source: 'migration',
      evidenceNote: 'Legacy CV evidence',
      startedAt: 100,
      completedAt: 100,
      createdAt: 200,
      updatedAt: 200,
    });
    expect(stored.audit).toHaveLength(1);

    progress = await student.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.templateId === templateId)?.migratedFromLegacy).toBe(false);
  });

  it('routes legacy key updates through the primary assigned template and its availability rules', async () => {
    const t = makeConvexTest();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const program = await createProgram(t, 'legacy-key-routing');
    const templateId = await asUser(t, program.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'cv',
      title: 'Program CV',
      type: 'cv',
      required: true,
      availableAt: 2_000,
      dueAt: 3_000,
      sortOrder: 10,
    });
    const student = asUser(t, program.studentId);

    await expect(
      student.mutation(api.milestones.updateMine, {
        key: 'cv_updated',
        status: 'in_progress',
      }),
    ).rejects.toThrow(/locked to in_progress/);

    now.mockReturnValue(2_500);
    const instanceId = await student.mutation(api.milestones.updateMine, {
      key: 'cv_updated',
      status: 'in_progress',
    });
    const stored = await t.run(async (ctx) => ({
      instance: await ctx.db.get(instanceId),
      legacyRows: (
        await ctx.db
          .query('userMilestones')
          .withIndex('by_user_key', (q) => q.eq('userId', program.studentId).eq('key', 'cv_updated'))
          .collect()
      ).filter((row) => row.templateId === undefined),
    }));
    expect(stored.instance).toMatchObject({
      templateId,
      key: 'cv_updated',
      status: 'in_progress',
      source: 'student',
      startedAt: 2_500,
    });
    expect(stored.legacyRows).toEqual([]);
  });

  it('applies cohort overrides without leaking templates across cohorts or tenants', async () => {
    const t = makeConvexTest();
    const alpha = await createProgram(t, 'alpha');
    const bravo = await createProgram(t, 'bravo');
    const secondStudentId = await seedUser(t, 'second.alpha@example.com');
    await inviteAndAccept(
      t,
      alpha.ownerId,
      alpha.organizationId,
      secondStudentId,
      'second.alpha@example.com',
      'student',
    );
    const secondCohortId = await asUser(t, alpha.ownerId).mutation(api.cohorts.create, {
      organizationId: alpha.organizationId,
      name: 'Second alpha cohort',
    });
    await asUser(t, alpha.ownerId).mutation(api.cohortEnrollments.inviteStudent, {
      cohortId: secondCohortId,
      email: 'second.alpha@example.com',
    });

    const organizationTemplate = await asUser(t, alpha.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: alpha.organizationId,
      templateKey: 'cv',
      title: 'Program CV',
      type: 'cv',
      required: true,
      sortOrder: 10,
    });
    const cohortTemplate = await asUser(t, alpha.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: alpha.organizationId,
      cohortId: alpha.cohortId,
      templateKey: 'cv',
      title: 'Cohort CV',
      type: 'cv',
      required: false,
      sortOrder: 10,
    });
    const foreignTemplate = await asUser(t, bravo.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: bravo.organizationId,
      cohortId: bravo.cohortId,
      templateKey: 'aws-certification',
      title: 'AWS certification',
      type: 'certification',
      required: true,
      sortOrder: 10,
    });

    const firstProgress = await asUser(t, alpha.studentId).query(api.milestones.getMyProgress, {});
    expect(firstProgress.milestones.some((item) => item.templateId === cohortTemplate)).toBe(true);
    expect(firstProgress.milestones.some((item) => item.templateId === organizationTemplate)).toBe(false);
    expect(firstProgress.milestones.some((item) => item.templateId === foreignTemplate)).toBe(false);

    const secondProgress = await asUser(t, secondStudentId).query(api.milestones.getMyProgress, {});
    expect(secondProgress.milestones.some((item) => item.templateId === organizationTemplate)).toBe(true);
    expect(secondProgress.milestones.some((item) => item.templateId === cohortTemplate)).toBe(false);

    await expect(
      asUser(t, alpha.studentId).mutation(api.milestones.updateMine, {
        templateId: organizationTemplate,
        status: 'in_progress',
      }),
    ).rejects.toThrow(/not assigned/);
    await expect(
      asUser(t, secondStudentId).mutation(api.milestones.updateMine, {
        templateId: cohortTemplate,
        status: 'in_progress',
      }),
    ).rejects.toThrow(/not assigned/);
    await expect(
      asUser(t, bravo.ownerId).query(api.milestones.listTemplates, {
        organizationId: alpha.organizationId,
      }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('validates waivers against the exact enrollment when a student belongs to multiple cohorts', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'waiver-enrollment');
    const owner = asUser(t, program.ownerId);
    const secondCohortId = await owner.mutation(api.cohorts.create, {
      organizationId: program.organizationId,
      name: 'Second waiver cohort',
    });
    const secondEnrollmentId = await owner.mutation(api.cohortEnrollments.inviteStudent, {
      cohortId: secondCohortId,
      email: 'student.waiver-enrollment@example.com',
    });
    const organizationTemplate = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      templateKey: 'cloud-certification',
      title: 'Program cloud certification',
      type: 'certification',
      required: true,
      sortOrder: 10,
    });
    const cohortOverride = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'cloud-certification',
      title: 'Cohort cloud certification',
      type: 'certification',
      required: true,
      sortOrder: 10,
    });

    await expect(
      owner.mutation(api.milestones.setWaiverForEnrollment, {
        templateId: organizationTemplate,
        enrollmentId: program.enrollmentId,
        status: 'waived',
      }),
    ).rejects.toThrow(/not assigned to this enrollment/);
    await expect(
      owner.mutation(api.milestones.setWaiverForEnrollment, {
        templateId: cohortOverride,
        enrollmentId: secondEnrollmentId,
        status: 'waived',
      }),
    ).rejects.toThrow(/not assigned to this enrollment/);

    await owner.mutation(api.milestones.setWaiverForEnrollment, {
      templateId: organizationTemplate,
      enrollmentId: secondEnrollmentId,
      status: 'waived',
    });
    const progress = await asUser(t, program.studentId).query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.templateId === organizationTemplate)?.status).toBe('waived');
    expect(progress.milestones.find((item) => item.templateId === cohortOverride)?.status).toBe('available');
  });

  it('keeps template configuration idempotent and validates dates', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'template-idempotency');
    const owner = asUser(t, program.ownerId);
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    const input = {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'linkedin-profile',
      title: 'LinkedIn profile',
      type: 'linkedin' as const,
      required: true,
      availableAt: 200,
      dueAt: 300,
      sortOrder: 20,
    };
    const firstId = await owner.mutation(api.milestones.configureTemplate, input);
    now.mockReturnValue(500);
    const secondId = await owner.mutation(api.milestones.configureTemplate, input);
    expect(secondId).toBe(firstId);
    expect(await t.run((ctx) => ctx.db.get(firstId))).toMatchObject({ createdAt: 100, updatedAt: 100 });

    await expect(
      owner.mutation(api.milestones.configureTemplate, {
        ...input,
        availableAt: 400,
        dueAt: 300,
      }),
    ).rejects.toThrow(/due date/);
  });

  it('supports multiple certification templates and keeps cohort overrides type-compatible', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'multiple-certifications');
    const owner = asUser(t, program.ownerId);
    const awsTemplate = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'aws-certification',
      title: 'AWS certification',
      type: 'certification',
      required: true,
      sortOrder: 10,
    });
    const azureTemplate = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'azure-certification',
      title: 'Azure certification',
      type: 'certification',
      required: false,
      sortOrder: 20,
    });
    expect(azureTemplate).not.toBe(awsTemplate);

    const progress = await asUser(t, program.studentId).query(api.milestones.getMyProgress, {});
    expect(
      progress.milestones.filter((item) => item.type === 'certification').map((item) => [item.title, item.required]),
    ).toEqual([
      ['AWS certification', true],
      ['Azure certification', false],
    ]);

    await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      templateKey: 'cv',
      title: 'Program CV',
      type: 'cv',
      required: true,
      sortOrder: 30,
    });
    await expect(
      owner.mutation(api.milestones.configureTemplate, {
        organizationId: program.organizationId,
        cohortId: program.cohortId,
        templateKey: 'cv',
        title: 'Wrong override type',
        type: 'certification',
        required: true,
        sortOrder: 30,
      }),
    ).rejects.toThrow(/same type/);
  });

  it('validates student transitions, evidence, audit records, and identical retries', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'transitions');
    const owner = asUser(t, program.ownerId);
    const student = asUser(t, program.studentId);
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    const templateId = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'aws-certification',
      title: 'AWS certification',
      type: 'certification',
      required: true,
      sortOrder: 10,
    });

    const instanceId = await student.mutation(api.milestones.updateMine, {
      templateId,
      status: 'in_progress',
      evidenceType: 'url',
      evidenceValue: 'https://example.com/certificate',
    });
    now.mockReturnValue(200);
    await student.mutation(api.milestones.updateMine, {
      templateId,
      status: 'completed',
    });
    now.mockReturnValue(300);
    const retryId = await student.mutation(api.milestones.updateMine, {
      templateId,
      status: 'completed',
    });
    expect(retryId).toBe(instanceId);
    await expect(
      student.mutation(api.milestones.updateMine, {
        templateId,
        status: 'in_progress',
      }),
    ).rejects.toThrow(/Invalid milestone transition/);

    const stored = await t.run(async (ctx) => ({
      row: await ctx.db.get(instanceId),
      audit: await ctx.db
        .query('milestoneAuditEvents')
        .withIndex('by_user_milestone', (q) => q.eq('userMilestoneId', instanceId))
        .collect(),
    }));
    expect(stored.row).toMatchObject({
      status: 'completed',
      evidenceType: 'url',
      evidenceValue: 'https://example.com/certificate',
      startedAt: 100,
      completedAt: 200,
      updatedAt: 200,
    });
    expect(stored.audit.map((event) => [event.event, event.actorRole, event.source, event.evidenceType])).toEqual([
      ['created', 'student', 'student', 'url'],
      ['transition', 'student', 'student', 'url'],
    ]);

    await expect(
      student.mutation(api.milestones.updateMine, {
        key: 'cv_updated',
        status: 'completed',
        evidenceType: 'url',
        evidenceValue: 'javascript:alert(1)',
      }),
    ).rejects.toThrow(/http or https/);
  });

  it('derives locked and overdue states and lets only org_admin grant or withdraw waivers', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'deadlines');
    const owner = asUser(t, program.ownerId);
    const coordinator = asUser(t, program.coordinatorId);
    const student = asUser(t, program.studentId);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const overdueTemplate = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'cv',
      title: 'Updated CV',
      type: 'cv',
      required: false,
      dueAt: 900,
      sortOrder: 10,
    });
    const lockedTemplate = await owner.mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'cloud-certification',
      title: 'Cloud certification',
      type: 'certification',
      required: true,
      availableAt: 2_000,
      dueAt: 3_000,
      sortOrder: 20,
    });

    let progress = await student.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.templateId === overdueTemplate)).toMatchObject({
      status: 'available',
      overdue: true,
    });
    expect(progress.milestones.find((item) => item.templateId === lockedTemplate)).toMatchObject({
      status: 'locked',
      overdue: false,
    });
    await expect(
      student.mutation(api.milestones.updateMine, {
        templateId: lockedTemplate,
        status: 'in_progress',
      }),
    ).rejects.toThrow(/locked to in_progress/);
    await expect(
      coordinator.mutation(api.milestones.setWaiverForEnrollment, {
        templateId: lockedTemplate,
        enrollmentId: program.enrollmentId,
        status: 'waived',
      }),
    ).rejects.toThrow(/Insufficient organization role/);
    await expect(
      student.mutation(api.milestones.setWaiverForEnrollment, {
        templateId: lockedTemplate,
        enrollmentId: program.enrollmentId,
        status: 'waived',
      }),
    ).rejects.toThrow(/Insufficient organization role/);

    const waivedId = await owner.mutation(api.milestones.setWaiverForEnrollment, {
      templateId: lockedTemplate,
      enrollmentId: program.enrollmentId,
      status: 'waived',
      reason: 'Approved program exception',
    });
    progress = await student.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.templateId === lockedTemplate)).toMatchObject({
      status: 'waived',
      evidenceNote: 'Approved program exception',
    });
    expect(progress.waivedCount).toBe(1);

    now.mockReturnValue(1_500);
    const retriedWaiverId = await owner.mutation(api.milestones.setWaiverForEnrollment, {
      templateId: lockedTemplate,
      enrollmentId: program.enrollmentId,
      status: 'waived',
    });
    expect(retriedWaiverId).toBe(waivedId);
    const retriedWaiver = await t.run(async (ctx) => ({
      row: await ctx.db.get(waivedId!),
      audit: await ctx.db
        .query('milestoneAuditEvents')
        .withIndex('by_user_milestone', (q) => q.eq('userMilestoneId', waivedId!))
        .collect(),
    }));
    expect(retriedWaiver.row).toMatchObject({
      updatedAt: 1_000,
      evidenceNote: 'Approved program exception',
    });
    expect(retriedWaiver.audit).toHaveLength(1);

    now.mockReturnValue(1_750);
    await owner.mutation(api.milestones.setWaiverForEnrollment, {
      templateId: lockedTemplate,
      enrollmentId: program.enrollmentId,
      status: 'available',
    });
    progress = await student.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.templateId === lockedTemplate)?.status).toBe('locked');
    const audit = await t.run((ctx) =>
      ctx.db
        .query('milestoneAuditEvents')
        .withIndex('by_user_milestone', (q) => q.eq('userMilestoneId', waivedId!))
        .collect(),
    );
    expect(audit.map((event) => [event.actorRole, event.toStatus])).toEqual([
      ['org_admin', 'waived'],
      ['org_admin', 'available'],
    ]);
  });

  it('allows coordinator to read tenant-scoped configuration but never administer templates or progress', async () => {
    const t = makeConvexTest();
    const alpha = await createProgram(t, 'permissions-alpha');
    const bravo = await createProgram(t, 'permissions-bravo');
    const templateId = await asUser(t, alpha.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: alpha.organizationId,
      templateKey: 'linkedin',
      title: 'Updated LinkedIn',
      type: 'linkedin',
      required: true,
      sortOrder: 10,
    });
    const coordinator = asUser(t, alpha.coordinatorId);
    const templates = await coordinator.query(api.milestones.listTemplates, {
      organizationId: alpha.organizationId,
    });
    expect(templates.map((template) => template._id)).toEqual([templateId]);

    await expect(
      coordinator.query(api.milestones.listTemplates, {
        organizationId: bravo.organizationId,
      }),
    ).rejects.toThrow(/Not authorized/);
    await expect(
      coordinator.mutation(api.milestones.configureTemplate, {
        organizationId: alpha.organizationId,
        templateKey: 'cv',
        title: 'Updated CV',
        type: 'cv',
        required: true,
        sortOrder: 20,
      }),
    ).rejects.toThrow(/Insufficient organization role/);
    await expect(
      asUser(t, alpha.studentId).query(api.milestones.listTemplates, {
        organizationId: alpha.organizationId,
      }),
    ).rejects.toThrow(/Insufficient organization role/);
  });

  it('does not infer certification completion from unrelated analyses or badges', async () => {
    const t = makeConvexTest();
    const program = await createProgram(t, 'no-inference');
    const templateId = await asUser(t, program.ownerId).mutation(api.milestones.configureTemplate, {
      organizationId: program.organizationId,
      cohortId: program.cohortId,
      templateKey: 'security-certification',
      title: 'Security certification',
      type: 'certification',
      required: true,
      sortOrder: 10,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('cvRoasts', {
        userId: program.studentId,
        cvContent: 'Analyzed but not updated',
        brutalityLevel: 'balanced',
        analysis: {
          atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 70,
          percentile: 'top 30%',
          sixSecondVerdict: 'Solid',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'Relevant',
        },
        createdAt: Date.now(),
      });
      await ctx.db.insert('userAchievements', {
        userId: program.studentId,
        badgeId: 'certification-complete',
        unlockedAt: Date.now(),
      });
    });

    const progress = await asUser(t, program.studentId).query(api.milestones.getMyProgress, {});
    expect(progress.completedCount).toBe(0);
    expect(progress.milestones.find((item) => item.templateId === templateId)?.status).toBe('available');
  });

  it('trims legacy evidence and enforces its length limit', async () => {
    const t = makeConvexTest();
    const studentId = await seedUser(t, 'evidence@example.com');
    const student = asUser(t, studentId);
    await student.mutation(api.milestones.updateMine, {
      key: 'cv_updated',
      status: 'completed',
      evidenceNote: '  Updated achievements and keywords  ',
    });
    const progress = await student.query(api.milestones.getMyProgress, {});
    expect(progress.milestones.find((item) => item.key === 'cv_updated')?.evidenceNote).toBe(
      'Updated achievements and keywords',
    );
    await expect(
      student.mutation(api.milestones.updateMine, {
        key: 'linkedin_updated',
        status: 'completed',
        evidenceNote: 'x'.repeat(501),
      }),
    ).rejects.toThrow(/500 characters/);
  });
});
