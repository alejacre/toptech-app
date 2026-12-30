// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { ConvexError } from 'convex/values';
import {
  JOB_APPLICATION_VALIDATION_ERROR,
  jobApplicationRejection,
  offeredWorkMode,
} from '../../../convex/lib/jobApplicationValidation';
import { makeConvexTest, seedSignedInUser, type ConvexTestHarness } from '../_convex-test-setup';

type StoredJob = Omit<Doc<'jobApplications'>, '_id' | '_creationTime'>;

const BASE_CREATE = {
  company: 'Example Co',
  role: 'Engineer',
  status: 'saved' as const,
};

async function seedJob(t: ConvexTestHarness, userId: Id<'users'>, overrides: Partial<StoredJob> = {}) {
  const now = Date.now();
  return t.run((ctx) =>
    ctx.db.insert('jobApplications', {
      userId,
      company: 'Existing Co',
      role: 'Engineer',
      status: 'saved',
      createdAt: now,
      updatedAt: now,
      ...overrides,
    }),
  );
}

async function expectValidation(promise: Promise<unknown>, field: string, reason: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({
    data: {
      code: JOB_APPLICATION_VALIDATION_ERROR,
      field,
      reason,
    },
  });
}

describe('jobApplications server validation', () => {
  it('requires authentication for create, update and remove', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'owner@example.com' }));
    const id = await seedJob(t, userId);

    await expect(t.mutation(api.jobApplications.create, BASE_CREATE)).rejects.toMatchObject({
      data: 'Not authenticated',
    });
    await expect(t.mutation(api.jobApplications.update, { id, role: 'Staff Engineer' })).rejects.toMatchObject({
      data: 'Not authenticated',
    });
    await expect(t.mutation(api.jobApplications.remove, { id })).rejects.toMatchObject({
      data: 'Not authenticated',
    });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ userId, company: 'Existing Co' });
  });

  it('trims every supplied string on create', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    const id = await asUser.mutation(api.jobApplications.create, {
      company: '  Example Co  ',
      role: '  Platform Engineer  ',
      jobDescription: '  Build reliable systems.  ',
      notes: '  Follow up on Monday.  ',
      location: '  Luxembourg  ',
      url: '  https://example.com/jobs/1  ',
      workMode: '  on-site  ',
      salaryMin: 80_000,
      salaryMax: 100_000,
      appliedAt: 0,
      interviewAt: 1,
      status: 'saved',
    });
    const row = await asUser.query(api.jobApplications.getById, { id });

    expect(row).toMatchObject({
      company: 'Example Co',
      role: 'Platform Engineer',
      jobDescription: 'Build reliable systems.',
      notes: 'Follow up on Monday.',
      location: 'Luxembourg',
      url: 'https://example.com/jobs/1',
      workMode: 'on-site',
      salaryMin: 80_000,
      salaryMax: 100_000,
      appliedAt: 0,
      interviewAt: 1,
    });
  });

  it('trims every supplied string on update', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await asUser.mutation(api.jobApplications.update, {
      id,
      company: '  Updated Co  ',
      role: '  Staff Engineer  ',
      jobDescription: '  Updated description.  ',
      notes: '  Updated notes.  ',
      location: '  Paris  ',
      url: '  http://example.com/jobs/2  ',
      workMode: '  remote  ',
    });
    const row = await asUser.query(api.jobApplications.getById, { id });

    expect(row).toMatchObject({
      company: 'Updated Co',
      role: 'Staff Engineer',
      jobDescription: 'Updated description.',
      notes: 'Updated notes.',
      location: 'Paris',
      url: 'http://example.com/jobs/2',
      workMode: 'remote',
    });
  });

  it.each([
    ['company', '   '],
    ['role', '\n\t'],
  ] as const)('rejects an empty required %s', async (field, value) => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    await expectValidation(
      asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, [field]: value }),
      field,
      'REQUIRED',
    );
  });

  it.each([
    ['company', 'x'.repeat(121)],
    ['role', 'x'.repeat(161)],
    ['jobDescription', 'x'.repeat(20_001)],
    ['notes', 'x'.repeat(10_001)],
    ['location', 'x'.repeat(241)],
    ['url', 'x'.repeat(2_049)],
  ] as const)('rejects %s beyond its server limit', async (field, value) => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    await expectValidation(
      asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, [field]: value }),
      field,
      'TOO_LONG',
    );
  });

  it('accepts both HTTP and HTTPS URLs', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    const httpId = await asUser.mutation(api.jobApplications.create, {
      ...BASE_CREATE,
      url: 'http://example.com/job',
    });
    const httpsId = await asUser.mutation(api.jobApplications.create, {
      ...BASE_CREATE,
      url: 'https://example.com/job',
    });

    expect((await asUser.query(api.jobApplications.getById, { id: httpId }))?.url).toBe('http://example.com/job');
    expect((await asUser.query(api.jobApplications.getById, { id: httpsId }))?.url).toBe('https://example.com/job');
  });

  it.each(['ftp://example.com/job', 'not a URL', 'https://user:secret@example.com/job'])(
    'rejects an invalid or credential-bearing URL: %s',
    async (url) => {
      const t = makeConvexTest();
      const { asUser } = await seedSignedInUser(t);

      await expectValidation(
        asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, url }),
        'url',
        'INVALID_URL',
      );
    },
  );

  it.each([
    ['salaryMin', Number.NaN],
    ['salaryMin', Number.POSITIVE_INFINITY],
    ['salaryMax', Number.NEGATIVE_INFINITY],
    ['salaryMax', -1],
  ] as const)('rejects invalid %s values', async (field, value) => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    await expectValidation(
      asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, [field]: value }),
      field,
      'INVALID_NUMBER',
    );
  });

  it('rejects a create salary range where min exceeds max', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    await expectValidation(
      asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, salaryMin: 120_000, salaryMax: 100_000 }),
      'salaryRange',
      'INVALID_RANGE',
    );
  });

  it.each(['remote', 'hybrid', 'onsite', 'on-site'] as const)(
    'accepts the supported work mode %s',
    async (workMode) => {
      const t = makeConvexTest();
      const { asUser } = await seedSignedInUser(t);

      const id = await asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, workMode });
      expect((await asUser.query(api.jobApplications.getById, { id }))?.workMode).toBe(workMode);
    },
  );

  it.each(['office', 'Remote', ''] as const)('rejects the unsupported work mode %s', async (workMode) => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    await expectValidation(
      asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, workMode }),
      'workMode',
      'INVALID_VALUE',
    );
  });

  it.each([
    ['appliedAt', Number.NaN],
    ['appliedAt', -1],
    ['interviewAt', Number.POSITIVE_INFINITY],
  ] as const)('rejects invalid %s timestamps', async (field, value) => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    await expectValidation(
      asUser.mutation(api.jobApplications.create, { ...BASE_CREATE, [field]: value }),
      field,
      'INVALID_NUMBER',
    );
  });

  it('validates updates against the merged effective salary pair', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId, { salaryMin: 100, salaryMax: 200 });

    await expectValidation(
      asUser.mutation(api.jobApplications.update, { id, salaryMin: 250 }),
      'salaryRange',
      'INVALID_RANGE',
    );
    await expectValidation(
      asUser.mutation(api.jobApplications.update, { id, salaryMax: 50 }),
      'salaryRange',
      'INVALID_RANGE',
    );

    await asUser.mutation(api.jobApplications.update, { id, salaryMin: 150 });
    expect(await asUser.query(api.jobApplications.getById, { id })).toMatchObject({
      salaryMin: 150,
      salaryMax: 200,
    });
  });

  it('rejects unrelated updates when the effective stored salary pair is invalid', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId, { salaryMin: 300, salaryMax: 200 });

    await expectValidation(
      asUser.mutation(api.jobApplications.update, { id, notes: 'Review salary' }),
      'salaryRange',
      'INVALID_RANGE',
    );
  });

  it('updates only supplied fields and preserves existing optional data', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId, {
      jobDescription: 'Existing description',
      url: 'https://example.com/existing',
      salaryMin: 80_000,
      salaryMax: 100_000,
      location: 'Madrid',
      workMode: 'hybrid',
      notes: 'Existing notes',
      appliedAt: 10,
      interviewAt: 20,
    });

    await asUser.mutation(api.jobApplications.update, { id, company: '  Renamed Co  ' });
    const row = await asUser.query(api.jobApplications.getById, { id });

    expect(row).toMatchObject({
      company: 'Renamed Co',
      jobDescription: 'Existing description',
      url: 'https://example.com/existing',
      salaryMin: 80_000,
      salaryMax: 100_000,
      location: 'Madrid',
      workMode: 'hybrid',
      notes: 'Existing notes',
      appliedAt: 10,
      interviewAt: 20,
    });
  });

  it('removes an application for its owner only', async () => {
    const t = makeConvexTest();
    const owner = await seedSignedInUser(t, { email: 'owner@example.com' });
    const outsider = await seedSignedInUser(t, { email: 'outsider@example.com' });
    const id = await seedJob(t, owner.userId);

    await expect(outsider.asUser.mutation(api.jobApplications.remove, { id })).rejects.toThrow('Not found');
    expect(await owner.asUser.query(api.jobApplications.getById, { id })).toMatchObject({
      userId: owner.userId,
      company: 'Existing Co',
    });

    await owner.asUser.mutation(api.jobApplications.remove, { id });
    expect(await owner.asUser.query(api.jobApplications.getById, { id })).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(id))).toBeNull();
  });

  it('keeps update ownership unchanged', async () => {
    const t = makeConvexTest();
    const owner = await seedSignedInUser(t, { email: 'owner@example.com' });
    const outsider = await seedSignedInUser(t, { email: 'outsider@example.com' });
    const id = await seedJob(t, owner.userId);

    await expect(outsider.asUser.mutation(api.jobApplications.update, { id, company: 'Hijacked Co' })).rejects.toThrow(
      'Not found',
    );

    expect(await owner.asUser.query(api.jobApplications.getById, { id })).toMatchObject({
      userId: owner.userId,
      company: 'Existing Co',
    });
  });
});

describe('jobApplicationRejection', () => {
  it('reads back the field and reason create refused, so the form can name the field', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const error = await asUser
      .mutation(api.jobApplications.create, { ...BASE_CREATE, url: 'ftp://example.com' })
      .catch((caught: unknown) => caught);
    expect(jobApplicationRejection(error)).toEqual({ field: 'url', reason: 'INVALID_URL' });
  });

  it('is null for any other error', () => {
    expect(jobApplicationRejection(new Error('network'))).toBeNull();
    expect(jobApplicationRejection(new ConvexError({ code: 'OTHER', field: 'url', reason: 'X' }))).toBeNull();
  });
});

describe('offeredWorkMode', () => {
  it('spells on-site the way clients are offered it and drops unknown modes', () => {
    expect(offeredWorkMode('on-site')).toBe('onsite');
    expect(offeredWorkMode(' remote ')).toBe('remote');
    expect(offeredWorkMode('flexible')).toBeUndefined();
    expect(offeredWorkMode(undefined)).toBeUndefined();
  });
});
