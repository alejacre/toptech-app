// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { JOB_APPLICATION_VALIDATION_ERROR } from '../../../convex/lib/jobApplicationValidation';
import { makeConvexTest, runFeatureRowEffects } from '../_convex-test-setup';

const resultArgs = {
  company: 'Acme',
  role: 'Backend Engineer',
  jobDescription: 'Build distributed services',
  overallScore: 82,
  recommendation: 'apply',
  recommendationReasoning: 'Strong skills match',
  dimensions: [{ key: 'skills_match', score: 82, reasoning: 'Java and AWS' }],
  gaps: ['Kubernetes'],
  strengths: ['Java'],
  model: 'claude-haiku-4-5-20251001',
};

async function seedUser() {
  const t = makeConvexTest();
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'user@test.com' }));
  return { t, asUser: t.withIdentity({ subject: userId as string }), userId };
}

describe('jobFitResults.createApplicationAndSave', () => {
  it('stores the score and recommendation derived from the dimensions, not the model arithmetic', async () => {
    const { t, asUser } = await seedUser();

    const created = await asUser.mutation(internal.jobFitResults.createApplicationAndSaveForUser, {
      ...resultArgs,
      overallScore: 95,
      recommendation: 'strong_apply',
      dimensions: [
        { key: 'skills_match', score: 40, reasoning: 'Few of the tools' },
        { key: 'experience_fit', score: 30, reasoning: 'Junior for the role' },
        { key: 'compensation_fit', score: -1, reasoning: 'No data' },
      ],
    });

    const fit = await t.run((ctx) => ctx.db.get(created.id));
    // (0.35*40 + 0.3*30) / 0.65 = 35.4
    expect(fit).toMatchObject({ overallScore: 35, recommendation: 'consider' });
  });

  it('creates the application and fit result together', async () => {
    const { t, asUser, userId } = await seedUser();

    const created = await asUser.mutation(internal.jobFitResults.createApplicationAndSaveForUser, resultArgs);
    await runFeatureRowEffects(t);

    const [job, fit, counts] = await Promise.all([
      t.run((ctx) => ctx.db.get(created.jobApplicationId)),
      t.run((ctx) => ctx.db.get(created.id)),
      t.run((ctx) => ctx.db.query('tableCounts').collect()),
    ]);
    expect(job).toMatchObject({ userId, company: 'Acme', status: 'saved' });
    // Same tracker contract as jobApplications.create: the first status is in the history.
    expect(job?.statusHistory).toEqual([{ status: 'saved', at: expect.any(Number) }]);
    expect(fit).toMatchObject({ userId, jobApplicationId: created.jobApplicationId, overallScore: 82 });
    expect(counts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tableName: 'jobFitResults', count: 1 }),
        expect.objectContaining({ tableName: `jobFitResults:user:${userId}`, count: 1 }),
      ]),
    );
  });

  it('trims the company and role it stores on the application', async () => {
    const { t, asUser } = await seedUser();

    const created = await asUser.mutation(internal.jobFitResults.createApplicationAndSaveForUser, {
      ...resultArgs,
      company: '  Acme  ',
      role: '\tBackend Engineer\n',
    });

    const job = await t.run((ctx) => ctx.db.get(created.jobApplicationId));
    expect(job).toMatchObject({ company: 'Acme', role: 'Backend Engineer' });
  });

  it('rejects a company over the tracker limit and stores neither row', async () => {
    const { t, asUser } = await seedUser();

    await expect(
      asUser.mutation(internal.jobFitResults.createApplicationAndSaveForUser, {
        ...resultArgs,
        company: 'x'.repeat(121),
      }),
    ).rejects.toMatchObject({
      data: { code: JOB_APPLICATION_VALIDATION_ERROR, field: 'company', reason: 'TOO_LONG' },
    });

    const [jobs, fits] = await Promise.all([
      t.run((ctx) => ctx.db.query('jobApplications').collect()),
      t.run((ctx) => ctx.db.query('jobFitResults').collect()),
    ]);
    expect(jobs).toEqual([]);
    expect(fits).toEqual([]);
  });

  it('does not create an application when quota validation rejects', async () => {
    const { t, asUser, userId } = await seedUser();
    await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++) {
        const jobApplicationId = await ctx.db.insert('jobApplications', {
          userId,
          company: `Existing ${i}`,
          role: 'Engineer',
          status: 'saved',
          createdAt: i + 1,
          updatedAt: i + 1,
        });
        await ctx.db.insert('jobFitResults', {
          userId,
          jobApplicationId,
          overallScore: 50,
          recommendation: 'consider',
          recommendationReasoning: '',
          dimensions: [],
          gaps: [],
          strengths: [],
          createdAt: i + 1,
        });
      }
    });

    await expect(asUser.mutation(internal.jobFitResults.createApplicationAndSaveForUser, resultArgs)).rejects.toThrow(
      /límite/,
    );
    const jobs = await t.run((ctx) => ctx.db.query('jobApplications').collect());
    expect(jobs).toHaveLength(2);
  });
});

describe('jobFitResults.saveForUser (score an existing application)', () => {
  const { company: _c, role: _r, jobDescription: _j, ...fitArgs } = resultArgs;

  async function seedApplication(t: ReturnType<typeof makeConvexTest>, userId: string) {
    return t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: userId as never,
        company: 'Acme',
        role: 'Engineer',
        status: 'applied',
        createdAt: 1,
        updatedAt: 1,
      }),
    );
  }

  it('attaches the fit to the caller own application without creating another one', async () => {
    const { t, asUser, userId } = await seedUser();
    const jobApplicationId = await seedApplication(t, userId);

    const id = await asUser.mutation(internal.jobFitResults.saveForUser, { jobApplicationId, ...fitArgs });

    const [fit, jobs] = await Promise.all([
      t.run((ctx) => ctx.db.get(id)),
      t.run((ctx) => ctx.db.query('jobApplications').collect()),
    ]);
    expect(fit).toMatchObject({ userId, jobApplicationId, overallScore: 82 });
    expect(jobs).toHaveLength(1);
  });

  it("refuses another user's application and stores nothing", async () => {
    const { t, asUser } = await seedUser();
    const otherId = await t.run((ctx) => ctx.db.insert('users', { email: 'other@test.com' }));
    const jobApplicationId = await seedApplication(t, otherId);

    await expect(asUser.mutation(internal.jobFitResults.saveForUser, { jobApplicationId, ...fitArgs })).rejects.toThrow(
      /not found/,
    );
    expect(await t.run((ctx) => ctx.db.query('jobFitResults').collect())).toEqual([]);
  });
});
