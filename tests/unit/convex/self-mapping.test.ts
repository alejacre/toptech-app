// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { AiJobPersistContext } from '../../../convex/lib/aiJobPersistContext';
import { makeConvexTest, runFeatureRowEffects, seedSignedInUser, type ConvexTestHarness } from '../_convex-test-setup';

const BRIDGE_SECRET = 'self-mapping-test-bridge';

const preferences = {
  wants: 'People and technology',
  avoid: 'Cold calling',
  workMode: 'hybrid' as const,
  location: 'Madrid',
  targetSalary: 38000,
  currencyCode: 'EUR',
};

const role = (title: string, fit: number) => ({
  title,
  fit,
  why: `Why ${title}`,
  transferableSkills: [{ market: 'Account management', evidence: 'Followed up 40 families' }],
  atsKeywords: ['Customer Success'],
  salary: { min: 30000, max: 40000, currencyCode: 'EUR' },
  companies: [{ name: 'Factorial', why: 'Growing CS team' }],
  contactTitles: ['Head of Customer Success'],
});

function createJob(
  asUser: ReturnType<ConvexTestHarness['withIdentity']>,
  type: string,
  persistContext: AiJobPersistContext,
  text = 'x',
) {
  return asUser.mutation(api.aiJobs.create, {
    bridgeSecret: BRIDGE_SECRET,
    type,
    systemPrompt: 'system',
    userMessage: JSON.stringify([{ type: 'text', text }]),
    toolDefinition: '{"name":"submit_self_mapping"}',
    toolChoiceType: 'tool',
    model: 'gpt-5-mini',
    maxTokens: 100,
    temperature: 0,
    persistContext,
  });
}

async function complete(t: ConvexTestHarness, jobId: Id<'aiJobs'>, roles: unknown[]) {
  await t.run((ctx) => ctx.db.patch(jobId, { status: 'processing' }));
  await t.mutation(internal.aiJobs.completeJob, { jobId, result: { roles }, modelUsed: 'gpt-5-mini' });
  return (await t.run((ctx) => ctx.db.get(jobId)))!;
}

async function firstMap(t: ConvexTestHarness, asUser: ReturnType<ConvexTestHarness['withIdentity']>) {
  const jobId = await createJob(asUser, 'selfMapping', { feature: 'selfMapping', preferences, locale: 'es' });
  const job = await complete(t, jobId, [role('Profesor de FP', 70), role('Customer Success Manager', 86)]);
  return job.resultId as Id<'selfMaps'>;
}

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
});
afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
});

describe('Self Mapping', () => {
  it('saves the map from the job result, best fit first, and shows it only to its owner', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);

    const mine = await asUser.query(api.selfMaps.getLatest, {});
    expect(mine).toMatchObject({ _id: mapId, preferences, refinementsLeft: 5, discarded: [] });
    expect(mine!.roles.map((r) => r.title)).toEqual(['Customer Success Manager', 'Profesor de FP']);

    const { asUser: other } = await seedSignedInUser(t, { email: 'other@test.com' });
    expect(await other.query(api.selfMaps.getLatest, {})).toBeNull();
  });

  it('counts each new map as one use of its own plan feature', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    await firstMap(t, asUser);
    // The free plan includes one map.
    await expect(
      createJob(asUser, 'selfMapping', { feature: 'selfMapping', preferences, locale: 'es' }, 'again'),
    ).rejects.toThrow();
  });

  it('recomputes the same map without the discarded roles and without spending a use', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);
    const discarded = [{ title: 'Profesor de FP', reason: 'No quiero volver a la docencia' }];

    const jobId = await createJob(asUser, 'selfMappingRefine', {
      feature: 'selfMappingRefine',
      selfMapId: mapId,
      discarded,
    });
    const job = await complete(t, jobId, [role('profesor de fp', 90), role('L&D Specialist', 81)]);

    expect(job.resultId).toBe(mapId);
    const map = await asUser.query(api.selfMaps.getLatest, {});
    // The roles not discarded stay; the recompute only adds new ones.
    expect(map!.roles.map((r) => r.title)).toEqual(['Customer Success Manager', 'L&D Specialist']);
    expect(map).toMatchObject({ discarded, refinementsLeft: 4 });
    expect(await t.run((ctx) => ctx.db.query('selfMaps').collect())).toHaveLength(1);
  });

  it('gives a retried identical recompute the running job, and refuses a different one while it runs', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);
    const context = {
      feature: 'selfMappingRefine' as const,
      selfMapId: mapId,
      discarded: [{ title: 'Profesor de FP', reason: 'No' }],
    };

    const first = await createJob(asUser, 'selfMappingRefine', context);
    expect(await createJob(asUser, 'selfMappingRefine', context)).toBe(first);
    await expect(createJob(asUser, 'selfMappingRefine', context, 'edited')).rejects.toThrow(/already running/);
  });

  it('counts each saved map for the admin usage totals', async () => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);
    await firstMap(t, asUser);
    await runFeatureRowEffects(t);
    const counter = await t.run((ctx) =>
      ctx.db
        .query('tableCounts')
        .withIndex('by_tableName', (q) => q.eq('tableName', `selfMaps:user:${userId}`))
        .first(),
    );
    expect(counter?.count).toBe(1);
  });

  it('never drops a role that stays when the recompute returns more roles than asked for', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const kept = Array.from({ length: 19 }, (_, i) => role(`Kept ${i}`, 50));
    const firstJob = await createJob(asUser, 'selfMapping', { feature: 'selfMapping', preferences, locale: 'es' });
    const mapId = (await complete(t, firstJob, [...kept, role('Profesor de FP', 70)])).resultId as Id<'selfMaps'>;

    const jobId = await createJob(asUser, 'selfMappingRefine', {
      feature: 'selfMappingRefine',
      selfMapId: mapId,
      discarded: [{ title: 'Profesor de FP', reason: 'No' }],
    });
    // Asked for one new role, the model returns three with a higher fit than every kept one.
    await complete(t, jobId, [role('New A', 90), role('New B', 89), role('New C', 88)]);

    const titles = (await asUser.query(api.selfMaps.getLatest, {}))!.roles.map((r) => r.title);
    expect(titles).toHaveLength(20);
    expect(titles[0]).toBe('New A');
    for (const r of kept) expect(titles).toContain(r.title);
  });

  it('refuses a recompute of someone else’s map, and after five recomputes', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);
    const refine = (as: ReturnType<ConvexTestHarness['withIdentity']>, n: number) =>
      createJob(
        as,
        'selfMappingRefine',
        {
          feature: 'selfMappingRefine',
          selfMapId: mapId,
          discarded: [{ title: `Role ${n}`, reason: 'No' }],
        },
        `refine ${n}`,
      );

    const { asUser: other } = await seedSignedInUser(t, { email: 'other@test.com' });
    await expect(refine(other, 0)).rejects.toThrow('Self map not found');

    for (let n = 1; n <= 5; n++) await complete(t, await refine(asUser, n), [role(`Kept ${n}`, 60)]);
    await expect(refine(asUser, 6)).rejects.toThrow('No recomputes left');
  });

  it('refuses a recompute with more discards, or longer text, than the form allows', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);
    const refine = (discarded: { title: string; reason: string }[]) =>
      createJob(asUser, 'selfMappingRefine', { feature: 'selfMappingRefine', selfMapId: mapId, discarded });
    await expect(refine(Array.from({ length: 11 }, (_, i) => ({ title: `R${i}`, reason: 'No' })))).rejects.toThrow(
      'Invalid discards',
    );
    await expect(refine([{ title: 'R', reason: 'x'.repeat(301) }])).rejects.toThrow('Invalid discards');
  });

  it('keeps up to five target roles per user, once each', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);

    const save = (title: string) => asUser.mutation(api.selfMaps.saveTargetRole, { selfMapId: mapId, title });
    await save('Customer Success Manager');
    await save('customer success manager');
    expect((await asUser.query(api.selfMaps.listTargetRoles, {})).map((r) => r.title)).toEqual([
      'Customer Success Manager',
    ]);

    for (const title of ['A', 'B', 'C', 'D']) await save(title);
    await expect(save('F')).rejects.toThrow('TARGET_ROLES_FULL');

    const [first] = await asUser.query(api.selfMaps.listTargetRoles, {});
    await asUser.mutation(api.selfMaps.removeTargetRole, { id: first!._id });
    expect(await asUser.query(api.selfMaps.listTargetRoles, {})).toHaveLength(4);

    const { asUser: other } = await seedSignedInUser(t, { email: 'other@test.com' });
    expect(await other.query(api.selfMaps.listTargetRoles, {})).toEqual([]);
    await expect(other.mutation(api.selfMaps.removeTargetRole, { id: first!._id })).rejects.toThrow();
  });

  it('saves a target role with its keywords and fit from the map', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);
    await asUser.mutation(api.selfMaps.saveTargetRole, { selfMapId: mapId, title: 'Customer Success Manager' });
    expect(await asUser.query(api.selfMaps.listTargetRoles, {})).toEqual([
      expect.objectContaining({ title: 'Customer Success Manager', fit: 86, atsKeywords: ['Customer Success'] }),
    ]);
  });
});

describe('Self Mapping contacts into the tracker', () => {
  const contact = (mapId: Id<'selfMaps'>, extra: Record<string, unknown> = {}) => ({
    selfMapId: mapId,
    roleTitle: 'Customer Success Manager',
    company: 'Factorial',
    contactTitle: 'Head of Customer Success',
    name: 'Ana Pérez',
    ...extra,
  });

  it('saves the person the user found as a networking contact from Self Mapping', async () => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);

    const id = await asUser.mutation(
      api.selfMaps.addContact,
      contact(mapId, { linkedinUrl: 'https://www.linkedin.com/in/example' }),
    );

    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      userId,
      name: 'Ana Pérez',
      company: 'Factorial',
      role: 'Head of Customer Success',
      linkedinUrl: 'https://www.linkedin.com/in/example',
      source: 'self_mapping',
      notes: 'Self Mapping: Customer Success Manager',
    });
  });

  it('only accepts a role, company and title that are on the caller’s own map, and a name', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    const mapId = await firstMap(t, asUser);

    await expect(asUser.mutation(api.selfMaps.addContact, contact(mapId, { company: 'Elsewhere' }))).rejects.toThrow();
    await expect(asUser.mutation(api.selfMaps.addContact, contact(mapId, { contactTitle: 'CEO' }))).rejects.toThrow();
    await expect(asUser.mutation(api.selfMaps.addContact, contact(mapId, { name: '  ' }))).rejects.toThrow();
    // Someone doing the role itself is a possible referral.
    await expect(
      asUser.mutation(api.selfMaps.addContact, contact(mapId, { contactTitle: 'Customer Success Manager' })),
    ).resolves.toBeDefined();
    const { asUser: other } = await seedSignedInUser(t, { email: 'other@test.com' });
    await expect(other.mutation(api.selfMaps.addContact, contact(mapId))).rejects.toThrow('Self map not found');
  });
});
