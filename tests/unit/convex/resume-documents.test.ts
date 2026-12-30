// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import { getFeatureUsageCount } from '../../../convex/lib/billingHelpers';

const content = {
  header: { name: 'Ada Lovelace', email: 'ada@example.com' },
  summary: 'Analyst and engineer.',
  experiences: [
    {
      company: 'Babbage & Co',
      role: 'Engineer',
      startDate: '1842',
      endDate: '1843',
      bullets: ['Wrote the first program'],
    },
  ],
  education: [{ school: 'Home', degree: 'Mathematics' }],
  skills: ['Mathematics', 'Logic'],
  languages: ['English'],
  certifications: [],
  customSections: [],
};

async function seedTwoUsers() {
  const t = makeConvexTest();
  const { firstUserId, secondUserId } = await t.run(async (ctx) => ({
    firstUserId: await ctx.db.insert('users', { email: 'first@example.com' }),
    secondUserId: await ctx.db.insert('users', { email: 'second@example.com' }),
  }));
  return {
    t,
    firstUserId,
    secondUserId,
    firstUser: t.withIdentity({ subject: firstUserId as string }),
    secondUser: t.withIdentity({ subject: secondUserId as string }),
  };
}

async function insertExtractJob(t: ConvexTestHarness, userId: Id<'users'>, overrides: Record<string, unknown> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('aiJobs', {
      userId,
      type: 'resumeExtract',
      status: 'completed',
      systemPrompt: '',
      userMessage: '[]',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'gpt-5-mini',
      maxTokens: 100,
      temperature: 0,
      result: content,
      modelUsed: 'gpt-5-mini',
      createdAt: Date.now(),
      resumeContext: { target: 'document', kind: 'extract' as const },
      ...overrides,
    }),
  );
}

describe('resumeDocuments ownership', () => {
  it('creates a document for the caller and hides it from everyone else', async () => {
    const { firstUser, secondUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });

    expect((await firstUser.query(api.resumeDocuments.getById, { id }))?.title).toBe('Mi CV');
    expect(await secondUser.query(api.resumeDocuments.getById, { id })).toBeNull();
    expect(await secondUser.query(api.resumeDocuments.getMyRecent, {})).toEqual([]);
  });

  it('refuses edits, duplicates and deletes from a non-owner', async () => {
    const { firstUser, secondUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });

    await expect(
      secondUser.mutation(api.resumeDocuments.updateSections, {
        id,
        patch: { summary: 'x' },
        userEditedPaths: ['summary'],
      }),
    ).rejects.toThrow(/not found/i);
    await expect(secondUser.mutation(api.resumeDocuments.duplicate, { id })).rejects.toThrow(/not found/i);
    await expect(secondUser.mutation(api.resumeDocuments.remove, { id })).rejects.toThrow(/not found/i);
    expect((await firstUser.query(api.resumeDocuments.getById, { id }))?.summary).toBe(content.summary);
  });

  it('rejects a document linked to another user’s job application', async () => {
    const { t, firstUserId, secondUser } = await seedTwoUsers();
    const jobApplicationId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: firstUserId,
        company: 'Example',
        role: 'Engineer',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    await expect(
      secondUser.mutation(api.resumeDocuments.create, { title: 'CV', locale: 'es', jobApplicationId }),
    ).rejects.toThrow(/not found/i);
  });

  it('lists the newest document first', async () => {
    const { firstUser } = await seedTwoUsers();
    await firstUser.mutation(api.resumeDocuments.create, { title: 'Older', locale: 'es' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await firstUser.mutation(api.resumeDocuments.create, { title: 'Newer', locale: 'es' });

    const recent = await firstUser.query(api.resumeDocuments.getMyRecent, {});
    expect(recent.map((d) => d.title)).toEqual(['Newer', 'Older']);
  });
});

describe('resumeDocuments editing', () => {
  it('merges a partial patch and records the edited paths as the user’s own text', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });

    await firstUser.mutation(api.resumeDocuments.updateSections, {
      id,
      patch: { summary: 'Edited summary' },
      userEditedPaths: ['summary'],
    });
    await firstUser.mutation(api.resumeDocuments.updateSections, {
      id,
      patch: { skills: ['TypeScript'] },
      userEditedPaths: ['summary', 'skills', 'skills', ' bad path!', 'experiences.0.bullets.1'],
    });

    const doc = await firstUser.query(api.resumeDocuments.getById, { id });
    expect(doc?.summary).toBe('Edited summary');
    expect(doc?.skills).toEqual(['TypeScript']);
    // Deduped and malformed entries dropped; the client set replaces the stored one.
    expect(doc?.userEditedPaths).toEqual(['summary', 'skills', 'experiences.0.bullets.1']);
  });

  it('rejects a body past the size caps even though the shape is valid', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });
    await expect(
      firstUser.mutation(api.resumeDocuments.updateSections, {
        id,
        patch: { skills: Array.from({ length: 61 }, (_, i) => `skill ${i}`) },
        userEditedPaths: ['skills'],
      }),
    ).rejects.toThrow(/size limits/i);
  });

  it.each([
    ['an experience date', { experiences: [{ company: 'A', role: 'B', startDate: 'x'.repeat(41), bullets: [] }] }],
    ['an experience location', { experiences: [{ company: 'A', role: 'B', location: 'x'.repeat(201), bullets: [] }] }],
    ['an education field', { education: [{ school: 'UPM', degree: 'Grado', field: 'x'.repeat(201) }] }],
    ['an education date', { education: [{ school: 'UPM', degree: 'Grado', endDate: 'x'.repeat(41) }] }],
    ['a custom section title', { customSections: [{ title: 'x'.repeat(201), items: [] }] }],
  ])('rejects %s longer than the PDF export accepts', async (_label, patch) => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });
    await expect(
      firstUser.mutation(api.resumeDocuments.updateSections, { id, patch, userEditedPaths: [] }),
    ).rejects.toThrow(/size limits/i);
  });

  it('accepts dates, locations and titles at the PDF limits', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });
    await firstUser.mutation(api.resumeDocuments.updateSections, {
      id,
      patch: {
        experiences: [{ company: 'A', role: 'B', location: 'x'.repeat(200), startDate: 'x'.repeat(40), bullets: [] }],
        education: [{ school: 'UPM', degree: 'Grado', field: 'x'.repeat(200), endDate: 'x'.repeat(40) }],
        customSections: [{ title: 'x'.repeat(200), items: [] }],
      },
      userEditedPaths: [],
    });
    expect((await firstUser.query(api.resumeDocuments.getById, { id }))?.customSections[0].title).toHaveLength(200);
  });

  it('duplicates into a variant that remembers its original', async () => {
    const { t, firstUserId, firstUser } = await seedTwoUsers();
    const jobApplicationId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: firstUserId,
        company: 'Example',
        role: 'Engineer',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });
    const variantId = await firstUser.mutation(api.resumeDocuments.duplicate, { id, jobApplicationId });
    const grandchildId = await firstUser.mutation(api.resumeDocuments.duplicate, { id: variantId });

    const variant = await firstUser.query(api.resumeDocuments.getById, { id: variantId });
    expect(variant?.parentDocumentId).toBe(id);
    expect(variant?.jobApplicationId).toBe(jobApplicationId);
    expect(variant?.experiences).toEqual(content.experiences);
    // Variants of variants still point at the root so the family stays flat.
    expect((await firstUser.query(api.resumeDocuments.getById, { id: grandchildId }))?.parentDocumentId).toBe(id);
    expect((await firstUser.query(api.resumeDocuments.getVariants, { id })).map((d) => d.id)).toEqual(
      expect.arrayContaining([variantId, grandchildId]),
    );
  });
});

describe('resumeDocuments settings', () => {
  it('stores target role, career stage and template, and copies them into a variant', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, {
      title: 'Mi CV',
      locale: 'es',
      content,
      targetRole: '  Analista de datos  ',
      careerLevel: 'student',
    });
    let doc = await firstUser.query(api.resumeDocuments.getById, { id });
    expect([doc?.targetRole, doc?.careerLevel, doc?.template]).toEqual(['Analista de datos', 'student', undefined]);

    await firstUser.mutation(api.resumeDocuments.updateSettings, { id, template: 'modern', targetRole: '' });
    doc = await firstUser.query(api.resumeDocuments.getById, { id });
    expect([doc?.targetRole, doc?.careerLevel, doc?.template]).toEqual([undefined, 'student', 'modern']);

    const variantId = await firstUser.mutation(api.resumeDocuments.duplicate, { id });
    const variant = await firstUser.query(api.resumeDocuments.getById, { id: variantId });
    expect([variant?.careerLevel, variant?.template]).toEqual(['student', 'modern']);
  });

  it('fills the contact fields left empty from the account, keeping what the person typed', async () => {
    const { firstUser } = await seedTwoUsers();
    const blank = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });
    expect((await firstUser.query(api.resumeDocuments.getById, { id: blank }))?.header.email).toBe('first@example.com');
    const typed = await firstUser.mutation(api.resumeDocuments.create, {
      title: 'Mi CV',
      locale: 'es',
      content: { ...content, header: { name: 'Ada', email: 'ada@personal.dev' } },
    });
    expect((await firstUser.query(api.resumeDocuments.getById, { id: typed }))?.header.email).toBe('ada@personal.dev');
  });

  it('keeps the exact edited fields a client-authored body names', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, {
      title: 'Mi CV',
      locale: 'es',
      content,
      userEditedPaths: ['summary', 'experiences.0.bullets.0', 'not a path!'],
    });
    expect((await firstUser.query(api.resumeDocuments.getById, { id }))?.userEditedPaths).toEqual([
      'summary',
      'experiences.0.bullets.0',
    ]);
  });

  it('caps the target role and refuses settings on another user’s document', async () => {
    const { firstUser, secondUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });
    await firstUser.mutation(api.resumeDocuments.updateSettings, { id, targetRole: 'R'.repeat(300) });
    expect((await firstUser.query(api.resumeDocuments.getById, { id }))?.targetRole).toHaveLength(120);
    await expect(secondUser.mutation(api.resumeDocuments.updateSettings, { id, template: 'modern' })).rejects.toThrow(
      /not found/i,
    );
  });
});

describe('resumeDocuments.appendItem', () => {
  it('keeps every item when several are appended at once, each marked as the user’s own', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });

    const results = await Promise.all([
      firstUser.mutation(api.resumeDocuments.appendItem, { id, list: 'skills', text: 'Airflow' }),
      firstUser.mutation(api.resumeDocuments.appendItem, { id, list: 'skills', text: 'dbt' }),
      firstUser.mutation(api.resumeDocuments.appendItem, {
        id,
        list: 'bullets',
        experienceIndex: 0,
        text: 'Orchestrated 40 daily pipelines',
      }),
    ]);

    const doc = await firstUser.query(api.resumeDocuments.getById, { id });
    expect(doc?.skills).toEqual(['Mathematics', 'Logic', 'Airflow', 'dbt']);
    expect(doc?.experiences[0].bullets).toEqual(['Wrote the first program', 'Orchestrated 40 daily pipelines']);
    expect(results.map((r) => r.path)).toEqual(['skills.2', 'skills.3', 'experiences.0.bullets.1']);
    expect(doc?.userEditedPaths).toEqual(expect.arrayContaining(['skills.2', 'skills.3', 'experiences.0.bullets.1']));
  });

  it('does not write an item the list already has', async () => {
    const { firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });
    const before = await firstUser.query(api.resumeDocuments.getById, { id });

    expect(await firstUser.mutation(api.resumeDocuments.appendItem, { id, list: 'skills', text: ' logic ' })).toEqual({
      path: 'skills.1',
      added: false,
    });
    expect(
      await firstUser.mutation(api.resumeDocuments.appendItem, { id, list: 'skills', text: 'ＭＡＴＨＥＭＡＴＩＣＳ' }),
    ).toEqual({ path: 'skills.0', added: false });
    expect(await firstUser.query(api.resumeDocuments.getById, { id })).toEqual(before);
  });

  it('refuses a missing experience, a full list and another user’s document', async () => {
    const { firstUser, secondUser } = await seedTwoUsers();
    const full = { ...content, languages: Array.from({ length: 15 }, (_, i) => `Language ${i}`) };
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content: full });

    await expect(
      firstUser.mutation(api.resumeDocuments.appendItem, { id, list: 'bullets', experienceIndex: 3, text: 'x' }),
    ).rejects.toThrow('Experience not found');
    await expect(
      firstUser.mutation(api.resumeDocuments.appendItem, { id, list: 'languages', text: 'Basque' }),
    ).rejects.toThrow('This list is full (15 items)');
    await expect(
      secondUser.mutation(api.resumeDocuments.appendItem, { id, list: 'skills', text: 'x' }),
    ).rejects.toThrow('not found');
  });
});

describe('resumeDocuments.remove', () => {
  it('deletes the document, frees its variants and keeps assists as billing records', async () => {
    const { t, firstUserId, firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });
    const variantId = await firstUser.mutation(api.resumeDocuments.duplicate, { id });
    const assistId = await t.run((ctx) =>
      ctx.db.insert('resumeAssists', {
        userId: firstUserId,
        documentId: id,
        target: 'summary',
        kind: 'improve',
        createdAt: Date.now(),
      }),
    );

    await firstUser.mutation(api.resumeDocuments.remove, { id });

    expect(await t.run((ctx) => ctx.db.get(id))).toBeNull();
    // The variant survives as its own root instead of pointing at a missing row.
    const variant = await t.run((ctx) => ctx.db.get(variantId));
    expect(variant).not.toBeNull();
    expect(variant?.parentDocumentId).toBeUndefined();
    // The assist is the month's usage record: it stays, unlinked.
    const assist = await t.run((ctx) => ctx.db.get(assistId));
    expect(assist).not.toBeNull();
    expect(assist?.documentId).toBeUndefined();
    expect(
      await t.run((ctx) =>
        getFeatureUsageCount(ctx.db, firstUserId, 'resumeBuilder', 'lifetime', Date.now(), undefined, Infinity),
      ),
    ).toBe(1);
  });
});

describe('resumeDocuments.createFromExtraction', () => {
  it('builds the document from the server-stored job result and is idempotent per job', async () => {
    const { t, firstUserId, firstUser } = await seedTwoUsers();
    const aiJobId = await insertExtractJob(t, firstUserId);

    const first = await firstUser.mutation(api.resumeDocuments.createFromExtraction, {
      aiJobId,
      title: '',
      locale: 'es',
    });
    const second = await firstUser.mutation(api.resumeDocuments.createFromExtraction, {
      aiJobId,
      title: 'ignored',
      locale: 'es',
    });

    expect(second).toBe(first);
    const doc = await firstUser.query(api.resumeDocuments.getById, { id: first });
    // Empty title falls back to the extracted name; nothing came from the client body.
    expect(doc?.title).toBe('Ada Lovelace');
    expect(doc?.experiences).toEqual(content.experiences);
    expect(doc?.userEditedPaths).toEqual([]);
  });

  it('refuses another user’s job, the wrong job type and an unfinished job', async () => {
    const { t, firstUserId, secondUser, firstUser } = await seedTwoUsers();
    const foreign = await insertExtractJob(t, firstUserId);
    await expect(
      secondUser.mutation(api.resumeDocuments.createFromExtraction, { aiJobId: foreign, title: 'x', locale: 'es' }),
    ).rejects.toThrow(/not found/i);

    const wrongType = await insertExtractJob(t, firstUserId, { type: 'resumeBuilder' });
    await expect(
      firstUser.mutation(api.resumeDocuments.createFromExtraction, { aiJobId: wrongType, title: 'x', locale: 'es' }),
    ).rejects.toThrow(/not found/i);

    const pending = await insertExtractJob(t, firstUserId, { status: 'pending', result: undefined });
    await expect(
      firstUser.mutation(api.resumeDocuments.createFromExtraction, { aiJobId: pending, title: 'x', locale: 'es' }),
    ).rejects.toThrow(/not completed/i);
  });
});

describe('resume assist quota', () => {
  const createBase = {
    bridgeSecret: BRIDGE_SECRET,
    systemPrompt: 's',
    userMessage: '[]',
    toolDefinition: '{}',
    toolChoiceType: 'tool',
    model: 'gpt-5-mini',
    maxTokens: 100,
    temperature: 0,
  };
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('lets an assist run while an extract is pending: extracting spends no assist', async () => {
    // Fake timers keep the scheduled processJob from running, so the extract stays pending.
    vi.useFakeTimers();
    const { t, firstUserId, firstUser } = await seedTwoUsers();
    await t.run((ctx) =>
      ctx.db.insert('userLimits', { userId: firstUserId, resumeBuilderLimit: 1, isBlocked: false, updatedAt: 0 }),
    );
    const docId = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es' });

    await firstUser.mutation(api.aiJobs.create, {
      ...createBase,
      type: 'resumeExtract',
      userMessage: 'placeholder cv text',
      resumeContext: { target: 'document', kind: 'extract' },
    });
    await firstUser.mutation(api.aiJobs.create, {
      ...createBase,
      type: 'resumeAssist',
      userMessage: 'placeholder summary',
      resumeContext: { documentId: docId, target: 'summary', kind: 'improve' },
    });
    // The single assist is now held by the pending proposal.
    await expect(
      firstUser.mutation(api.aiJobs.create, {
        ...createBase,
        type: 'resumeAssist',
        userMessage: 'placeholder headline',
        resumeContext: { documentId: docId, target: 'headline', kind: 'improve' },
      }),
    ).rejects.toThrow(/límite/);

    const jobs = await t.run((ctx) => ctx.db.query('aiJobs').collect());
    expect(jobs.map((job) => [job.type, job.status])).toEqual([
      ['resumeExtract', 'pending'],
      ['resumeAssist', 'pending'],
    ]);
  });

  it('records the extraction once, none when it fails, and spends no assist', async () => {
    const { t, firstUserId } = await seedTwoUsers();
    const jobId = await insertExtractJob(t, firstUserId, { status: 'processing', result: undefined });

    await t.mutation(internal.aiJobs.completeJob, { jobId, result: content, modelUsed: 'gpt-5-mini' });
    // A late duplicate write must not double-charge.
    await t.mutation(internal.aiJobs.completeJob, { jobId, result: content, modelUsed: 'gpt-5-mini' });

    const failedId = await insertExtractJob(t, firstUserId, { status: 'processing', result: undefined });
    await t.mutation(internal.aiJobs.failJob, { jobId: failedId, error: 'MALFORMED_TOOL_OUTPUT' });

    const assists = await t.run((ctx) => ctx.db.query('resumeAssists').collect());
    expect(assists).toHaveLength(1);
    expect(assists[0]).toMatchObject({ userId: firstUserId, kind: 'extract', target: 'document', aiJobId: jobId });

    const used = await t.run((ctx) =>
      getFeatureUsageCount(ctx.db, firstUserId, 'resumeBuilder', 'lifetime', Date.now(), undefined, Infinity),
    );
    expect(used).toBe(0);
  });

  it('does not count documents, edits or duplicates as usage', async () => {
    const { t, firstUserId, firstUser } = await seedTwoUsers();
    const id = await firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });
    await firstUser.mutation(api.resumeDocuments.updateSections, { id, patch: { summary: 'x' }, userEditedPaths: [] });
    await firstUser.mutation(api.resumeDocuments.duplicate, { id });

    const used = await t.run((ctx) =>
      getFeatureUsageCount(ctx.db, firstUserId, 'resumeBuilder', 'lifetime', Date.now(), undefined, Infinity),
    );
    expect(used).toBe(0);
  });

  it('refuses a resume job without its context and a foreign document in it', async () => {
    const { t, firstUserId, firstUser, secondUser } = await seedTwoUsers();
    await t.run((ctx) =>
      ctx.db.insert('userLimits', { userId: firstUserId, resumeBuilderLimit: 5, isBlocked: false, updatedAt: 0 }),
    );
    const docId = await secondUser.mutation(api.resumeDocuments.create, { title: 'Theirs', locale: 'es' });

    await expect(firstUser.mutation(api.aiJobs.create, { ...createBase, type: 'resumeAssist' })).rejects.toThrow(
      /resumeContext/,
    );
    await expect(
      firstUser.mutation(api.aiJobs.create, {
        ...createBase,
        type: 'resumeAssist',
        resumeContext: { documentId: docId, target: 'summary', kind: 'improve' },
      }),
    ).rejects.toThrow(/not found/i);
    await expect(
      firstUser.mutation(api.aiJobs.create, {
        ...createBase,
        type: 'cvRoast',
        resumeContext: { target: 'summary', kind: 'improve' },
      }),
    ).rejects.toThrow(/resumeContext/);
  });
});

describe('questions then rewrite: one assist for both', () => {
  const base = {
    bridgeSecret: BRIDGE_SECRET,
    systemPrompt: 's',
    toolDefinition: '{}',
    toolChoiceType: 'tool',
    model: 'gpt-5-mini',
    maxTokens: 100,
    temperature: 0,
  };
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  async function questionsJob(limit: number) {
    const ctx = await seedTwoUsers();
    await ctx.t.run((db) =>
      db.db.insert('userLimits', {
        userId: ctx.firstUserId,
        resumeBuilderLimit: limit,
        isBlocked: false,
        updatedAt: 0,
      }),
    );
    const docId = await ctx.firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });
    const target = 'experiences.0.bullets';
    const qId = await ctx.firstUser.mutation(api.aiJobs.create, {
      ...base,
      type: 'resumeQuestions',
      userMessage: 'questions',
      resumeContext: { documentId: docId, target, kind: 'questions' },
    });
    await ctx.t.mutation(internal.aiJobs.completeJob, {
      jobId: qId,
      result: { questions: [] },
      modelUsed: 'gpt-5-mini',
    });
    return { ...ctx, docId, target, qId };
  }

  it('counts a billed assist on the admin counters, not the prepaid rewrite or an extraction', async () => {
    const { t, firstUser, firstUserId, docId, target, qId } = await questionsJob(1);
    const rewriteId = await firstUser.mutation(api.aiJobs.create, {
      ...base,
      type: 'resumeAssist',
      userMessage: 'rewrite',
      resumeContext: { documentId: docId, target, kind: 'improve', prepaidByJobId: qId },
    });
    await t.mutation(internal.aiJobs.completeJob, {
      jobId: rewriteId,
      result: { proposals: [] },
      modelUsed: 'gpt-5-mini',
    });
    const extractId = await insertExtractJob(t, firstUserId, { status: 'processing', result: undefined });
    await t.mutation(internal.aiJobs.completeJob, { jobId: extractId, result: content, modelUsed: 'gpt-5-mini' });

    const counts = await t.run((ctx) => ctx.db.query('tableCounts').collect());
    const assistCounts = counts
      .filter((row) => row.tableName.startsWith('resumeAssists'))
      .map((row) => [row.tableName, row.count]);
    expect(assistCounts.sort()).toEqual([
      ['resumeAssists', 1],
      [`resumeAssists:user:${firstUserId}`, 1],
    ]);
  });

  it('charges the questions and not the rewrite that uses them, even with no quota left', async () => {
    const { t, firstUser, firstUserId, docId, target, qId } = await questionsJob(1);
    const rewriteId = await firstUser.mutation(api.aiJobs.create, {
      ...base,
      type: 'resumeAssist',
      userMessage: 'rewrite',
      resumeContext: { documentId: docId, target, kind: 'improve', prepaidByJobId: qId },
    });
    await t.mutation(internal.aiJobs.completeJob, {
      jobId: rewriteId,
      result: { proposals: [] },
      modelUsed: 'gpt-5-mini',
    });

    const assists = await t.run((ctx) => ctx.db.query('resumeAssists').collect());
    expect(assists.map((a) => [a.kind, a.aiJobId])).toEqual([['questions', qId]]);
    expect(
      await t.run((ctx) =>
        getFeatureUsageCount(ctx.db, firstUserId, 'resumeBuilder', 'lifetime', Date.now(), undefined, Infinity),
      ),
    ).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(qId)))?.prepaidUsedAt).toBeTypeOf('number');
  });

  it('pays for one rewrite only, for the same field and document, and only to its owner', async () => {
    const { t, firstUser, secondUser, docId, target, qId } = await questionsJob(5);
    const prepaid = (overrides: Record<string, unknown>) => ({
      ...base,
      type: 'resumeAssist',
      userMessage: `rewrite ${Math.random()}`,
      resumeContext: { documentId: docId, target, kind: 'improve' as const, prepaidByJobId: qId, ...overrides },
    });
    await expect(firstUser.mutation(api.aiJobs.create, prepaid({ target: 'summary' }))).rejects.toThrow(/prepaid/i);
    await expect(secondUser.mutation(api.aiJobs.create, prepaid({ documentId: undefined }))).rejects.toThrow(
      /prepaid/i,
    );

    const first = await firstUser.mutation(api.aiJobs.create, prepaid({}));
    // While the first one runs, a second free rewrite is refused.
    await expect(firstUser.mutation(api.aiJobs.create, prepaid({}))).rejects.toThrow(/prepaid/i);
    await t.mutation(internal.aiJobs.completeJob, { jobId: first, result: { proposals: [] }, modelUsed: 'gpt-5-mini' });
    await expect(firstUser.mutation(api.aiJobs.create, prepaid({}))).rejects.toThrow(/prepaid/i);
  });
});

describe('prepaid rewrite: retries and attempts', () => {
  const base = {
    bridgeSecret: BRIDGE_SECRET,
    systemPrompt: 's',
    toolDefinition: '{}',
    toolChoiceType: 'tool',
    model: 'gpt-5-mini',
    maxTokens: 100,
    temperature: 0,
  };
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  async function paid() {
    const ctx = await seedTwoUsers();
    await ctx.t.run((db) =>
      db.db.insert('userLimits', { userId: ctx.firstUserId, resumeBuilderLimit: 1, isBlocked: false, updatedAt: 0 }),
    );
    const docId = await ctx.firstUser.mutation(api.resumeDocuments.create, { title: 'Mi CV', locale: 'es', content });
    const qId = await ctx.firstUser.mutation(api.aiJobs.create, {
      ...base,
      type: 'resumeQuestions',
      userMessage: 'questions',
      resumeContext: { documentId: docId, target: 'summary', kind: 'questions' },
    });
    await ctx.t.mutation(internal.aiJobs.completeJob, {
      jobId: qId,
      result: { questions: [] },
      modelUsed: 'gpt-5-mini',
    });
    const rewrite = (userMessage: string) =>
      ctx.firstUser.mutation(api.aiJobs.create, {
        ...base,
        type: 'resumeAssist',
        userMessage,
        resumeContext: { documentId: docId, target: 'summary', kind: 'improve' as const, prepaidByJobId: qId },
      });
    return { ...ctx, rewrite };
  }

  it('returns the running rewrite to a retried request instead of refusing it', async () => {
    const { rewrite } = await paid();
    const first = await rewrite('same payload');
    expect(await rewrite('same payload')).toBe(first);
  });

  it('allows a few attempts after rejected rewrites, then stops', async () => {
    const { t, rewrite } = await paid();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = await rewrite(`attempt ${attempt}`);
      await t.mutation(internal.aiJobs.failJob, { jobId: id, error: 'MALFORMED_TOOL_OUTPUT' });
    }
    await expect(rewrite('attempt 4')).rejects.toThrow(/no attempts left/);
  });
});

describe('legacy import and roast lookup', () => {
  async function insertLegacy(t: ConvexTestHarness, userId: Id<'users'>, roastId: Id<'cvRoasts'>) {
    return t.run((ctx) =>
      ctx.db.insert('generatedResumes', {
        userId,
        roastId,
        sections: [
          { sectionName: 'Summary', originalText: 'x', improvedText: 'Analyst and engineer.', tips: ['t'] },
          { sectionName: 'Skills', originalText: 'x', improvedText: 'Maths, Logic', tips: ['t'] },
        ],
        atsKeywords: ['Maths'],
        locale: 'en',
        createdAt: Date.now(),
      }),
    );
  }
  async function insertRoast(t: ConvexTestHarness, userId: Id<'users'>) {
    return t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'CV text',
        brutalityLevel: 'brutal',
        analysis: {
          atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 70,
          percentile: 'top 30%',
          sixSecondVerdict: 'Clear',
          sections: [],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'Solid',
        },
        createdAt: Date.now(),
      }),
    );
  }

  it('imports a legacy result once, without touching quota, and only for its owner', async () => {
    const { t, firstUserId, firstUser, secondUser } = await seedTwoUsers();
    const roastId = await insertRoast(t, firstUserId);
    const legacyId = await insertLegacy(t, firstUserId, roastId);

    await expect(
      secondUser.mutation(api.resumeDocuments.importFromGeneratedResume, { generatedResumeId: legacyId }),
    ).rejects.toThrow(/not found/i);

    const first = await firstUser.mutation(api.resumeDocuments.importFromGeneratedResume, {
      generatedResumeId: legacyId,
    });
    const second = await firstUser.mutation(api.resumeDocuments.importFromGeneratedResume, {
      generatedResumeId: legacyId,
    });
    expect(second).toBe(first);

    const doc = await firstUser.query(api.resumeDocuments.getById, { id: first });
    expect(doc?.summary).toBe('Analyst and engineer.');
    expect(doc?.skills).toEqual(['Maths', 'Logic']);
    expect(doc?.sourceRoastId).toBe(roastId);
    // The legacy builder never stored contact details: the account fills the gap
    // so the editor does not open on an empty header.
    expect(doc?.header.email).toBe('first@example.com');
    expect(
      await t.run((ctx) =>
        getFeatureUsageCount(ctx.db, firstUserId, 'resumeBuilder', 'lifetime', Date.now(), undefined, Infinity),
      ),
    ).toBe(0);

    // The roast page finds the imported document as "Mi CV" for that roast; strangers do not.
    expect((await firstUser.query(api.resumeDocuments.getForRoast, { roastId }))?.id).toBe(first);
    expect(await secondUser.query(api.resumeDocuments.getForRoast, { roastId })).toBeNull();
  });
});
