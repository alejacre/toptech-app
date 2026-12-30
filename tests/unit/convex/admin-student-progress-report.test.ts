// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('admin.getStudentProgressReport', () => {
  it('rejects unauthenticated and non-admin callers', async () => {
    const t = makeConvexTest();
    const { studentId, regularId } = await t.run(async (ctx) => {
      const studentId = await ctx.db.insert('users', { email: 'student@test.com' });
      const regularId = await ctx.db.insert('users', { email: 'regular@test.com' });
      return { studentId, regularId };
    });

    await expect(t.action(api.admin.getStudentProgressReport, { userIds: [studentId] })).rejects.toThrow(
      /Not authenticated/,
    );
    await expect(
      t
        .withIdentity({ subject: regularId as string })
        .action(api.admin.getStudentProgressReport, { userIds: [studentId] }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('returns compact progress, preparation, and deterministic next steps', async () => {
    const t = makeConvexTest();
    const { adminId, activeStudentId, newStudentId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const activeStudentId = await ctx.db.insert('users', {
        email: 'active@test.com',
        createdAt: 50,
      });
      const newStudentId = await ctx.db.insert('users', {
        email: 'new@test.com',
        createdAt: 75,
      });

      await ctx.db.insert('userProfiles', {
        userId: activeStudentId,
        summary: 'sensitive profile summary',
        rawResponses: [{ question: 'Private?', response: 'Secret', responseMethod: 'text' }],
        createdAt: 100,
        updatedAt: 150,
      });

      const firstJobId = await ctx.db.insert('jobApplications', {
        userId: activeStudentId,
        company: 'Private company',
        role: 'Engineer',
        notes: 'sensitive job notes',
        status: 'applied',
        createdAt: 400,
        updatedAt: 500,
      });
      await ctx.db.insert('jobApplications', {
        userId: activeStudentId,
        company: 'Second company',
        role: 'Engineer',
        status: 'interview',
        createdAt: 450,
        updatedAt: 600,
      });

      await ctx.db.insert('cvRoasts', {
        userId: activeStudentId,
        cvContent: 'sensitive cv content',
        brutalityLevel: 'honest',
        analysis: {
          atsScore: { score: 80, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 82,
          percentile: 'top 20%',
          sixSecondVerdict: 'private verdict',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'private recruiter notes',
        },
        jobApplicationId: firstJobId,
        createdAt: 200,
      });

      await ctx.db.insert('linkedinReviews', {
        userId: activeStudentId,
        profileData: {
          hasPhoto: true,
          hasBanner: false,
        },
        analysis: {
          overallScore: 75,
          sevenSecondVerdict: 'private linkedin verdict',
          subscores: {
            firstImpression: 75,
            recruiterAppeal: 75,
            keywordOptimization: 75,
          },
          sections: [],
          keywordAnalysis: { found: [], missing: [], tip: 'private tip' },
          headlineSuggestions: [],
          quickWins: [],
        },
        createdAt: 300,
      });

      await ctx.db.insert('salaryAnalyses', {
        userId: activeStudentId,
        formData: {
          role: 'Engineer',
          companyOrSector: 'Tech',
          location: 'Madrid',
          yearsExperience: '5',
        },
        analysis: {
          baseRange: { low: 1, median: 2, high: 3 },
          totalCompRange: { low: 1, high: 3 },
          byCompanyType: [],
          negotiationTips: [],
          marketContext: 'private market context',
        },
        jobApplicationId: firstJobId,
        createdAt: 550,
      });

      await ctx.db.insert('generatedResumes', {
        userId: activeStudentId,
        atsKeywords: [],
        locale: 'es',
        jobApplicationId: firstJobId,
        createdAt: 580,
      });

      return { adminId, activeStudentId, newStudentId };
    });

    const result = await t.withIdentity({ subject: adminId as string }).action(api.admin.getStudentProgressReport, {
      userIds: [activeStudentId, newStudentId, activeStudentId],
    });

    expect(result).toMatchObject({
      requestedCount: 2,
      foundCount: 2,
      missingCount: 0,
      maxUsers: 25,
      readBudget: {
        activityDocumentsPerSource: 9,
        maxDocuments: 1626,
      },
    });

    expect(result.rows[0]).toEqual({
      userId: activeStudentId,
      email: 'active@test.com',
      accountCreatedAt: 50,
      activationStatus: 'activated',
      activatedAt: 100,
      lastActivityAt: 600,
      onboardingStatus: 'completed',
      cv: { count: 1, latestAt: 200 },
      linkedin: { count: 1, latestAt: 300 },
      applications: {
        total: 2,
        active: 2,
        applied: 1,
        interviewing: 1,
        offers: 0,
        closed: 0,
      },
      preparation: {
        jobsWithPreparation: 1,
        fullyPreparedJobs: 0,
        maxCompletedSteps: 3,
      },
      dataCompleteness: 'complete',
      nextStep: 'prepare_application',
    });

    expect(result.rows[1]).toMatchObject({
      userId: newStudentId,
      email: 'new@test.com',
      accountCreatedAt: 75,
      activationStatus: 'not_started',
      activatedAt: null,
      lastActivityAt: null,
      onboardingStatus: 'not_started',
      cv: { count: 0, latestAt: null },
      linkedin: { count: 0, latestAt: null },
      applications: { total: 0 },
      preparation: {
        jobsWithPreparation: 0,
        fullyPreparedJobs: 0,
        maxCompletedSteps: 0,
      },
      dataCompleteness: 'complete',
      nextStep: 'complete_onboarding',
    });

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('sensitive');
    expect(serialized).not.toContain('private');

    // Every staff progress read leaves a server-side, client-unskippable
    // audit row recording who read which students.
    const auditRows = await t.run((ctx) => ctx.db.query('mcpAuditLog').collect());
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      tool: 'admin.getStudentProgressReport',
      role: 'admin',
      userId: adminId,
      isError: false,
    });
    expect(auditRows[0].studentUserIds).toEqual([activeStudentId, newStudentId]);
    expect(auditRows[0].argsSummary).not.toContain('@test.com');
  });

  it('writes no audit row for rejected callers', async () => {
    const t = makeConvexTest();
    const { studentId, regularId } = await t.run(async (ctx) => {
      const studentId = await ctx.db.insert('users', { email: 'student@test.com' });
      const regularId = await ctx.db.insert('users', { email: 'regular@test.com' });
      return { studentId, regularId };
    });

    await expect(
      t
        .withIdentity({ subject: regularId as string })
        .action(api.admin.getStudentProgressReport, { userIds: [studentId] }),
    ).rejects.toThrow(/Not authorized/);
    expect(await t.run((ctx) => ctx.db.query('mcpAuditLog').collect())).toHaveLength(0);
  });

  it('enforces the 25-user bound', async () => {
    const t = makeConvexTest();
    const { adminId, userIds } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const userIds = [];
      for (let index = 0; index < 26; index++) {
        userIds.push(await ctx.db.insert('users', { email: `student-${index}@test.com` }));
      }
      return { adminId, userIds };
    });

    await expect(
      t.withIdentity({ subject: adminId as string }).action(api.admin.getStudentProgressReport, { userIds }),
    ).rejects.toThrow(/Select between 1 and 25 users/);
  });

  it('marks rows as truncated when an activity type reaches the read bound', async () => {
    const t = makeConvexTest();
    const { adminId, studentId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const studentId = await ctx.db.insert('users', { email: 'busy@test.com' });
      for (let index = 0; index < 9; index++) {
        await ctx.db.insert('jobApplications', {
          userId: studentId,
          company: `Company ${index}`,
          role: 'Engineer',
          status: 'applied',
          createdAt: index,
          updatedAt: index,
        });
      }
      return { adminId, studentId };
    });

    const result = await t.withIdentity({ subject: adminId as string }).action(api.admin.getStudentProgressReport, {
      userIds: [studentId],
    });

    expect(result.rows[0].dataCompleteness).toBe('truncated');
    expect(result.rows[0].applications.total).toBe(8);
  });
});
