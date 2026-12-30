// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { UPLOAD_CLAIM_WINDOW_MS } from '../../../convex/lib/uploadGuards';

/**
 * Jobs that read stored images (a scanned CV, LinkedIn screenshots) carry the
 * same placeholder text for every upload, so the images are part of what makes
 * two requests the same request. The routes upload before `aiJobs.create`
 * admits the job, so an upload the job never ends up referencing (a
 * deduplicated retry, a refusal) must not stay in storage.
 */

const BRIDGE_SECRET = 'ai-job-images-bridge';

// A scanned CV read by resumeExtract: the text is the same placeholder for every scan.
const scanExtract = {
  bridgeSecret: BRIDGE_SECRET,
  type: 'resumeExtract',
  systemPrompt: 'Trusted system prompt',
  userMessage: 'scanned cv placeholder',
  toolDefinition: '{"name":"submit_resume","input_schema":{"type":"object"}}',
  toolChoiceType: 'tool',
  toolChoiceName: 'submit_resume',
  model: 'gpt-5-mini',
  maxTokens: 4096,
  temperature: 0,
  resumeContext: { target: 'document' as const, kind: 'extract' as const },
};

type Harness = ReturnType<typeof makeConvexTest>;

async function seedUser(t: Harness, email = 'scan@example.com') {
  const userId = await t.run((ctx) => ctx.db.insert('users', { email }));
  return { userId, asUser: t.withIdentity({ subject: userId as string }) };
}

function storeImage(t: Harness, bytes: string): Promise<Id<'_storage'>> {
  return t.run((ctx) => ctx.storage.store(new Blob([bytes], { type: 'image/png' })));
}

function storedFile(t: Harness, id: Id<'_storage'>) {
  return t.run((ctx) => ctx.db.system.get(id));
}

describe('aiJobs.create with stored images', () => {
  beforeEach(() => {
    // Fake timers keep the scheduled processJob from running, so jobs stay pending.
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('starts a new job for a different scan sent with the same settings', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const scanA = await storeImage(t, 'scan of CV A');
    const scanB = await storeImage(t, 'scan of CV B');

    const jobA = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [scanA] });
    const jobB = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [scanB] });

    expect(jobB).not.toBe(jobA);
    const jobs = await t.run((ctx) => ctx.db.query('aiJobs').collect());
    expect(jobs.map((job) => job.imageStorageIds)).toEqual([[scanA], [scanB]]);
    expect(await storedFile(t, scanB)).not.toBeNull();
  });

  it('starts a new job when the screenshots are the same set in another order or one more', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const first = await storeImage(t, 'screenshot 1');
    const second = await storeImage(t, 'screenshot 2');
    const third = await storeImage(t, 'screenshot 3');

    const original = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [first, second] });
    const reordered = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [second, first] });
    const extended = await asUser.mutation(api.aiJobs.create, {
      ...scanExtract,
      imageStorageIds: [first, second, third],
    });
    const textOnly = await asUser.mutation(api.aiJobs.create, scanExtract);

    expect(new Set([original, reordered, extended, textOnly]).size).toBe(4);
  });

  it('returns the running job for a double submit of the same scan and deletes the second upload', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const firstUpload = await storeImage(t, 'scan of CV A');
    const secondUpload = await storeImage(t, 'scan of CV A');

    const first = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [firstUpload] });
    const retry = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [secondUpload] });

    expect(retry).toBe(first);
    expect(await t.run((ctx) => ctx.db.query('aiJobs').collect())).toHaveLength(1);
    // The running job keeps reading its own copy; the duplicate no row references is gone.
    expect(await storedFile(t, firstUpload)).not.toBeNull();
    expect(await storedFile(t, secondUpload)).toBeNull();
  });

  it('keeps the image a deduplicated retry shares with the running job', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const upload = await storeImage(t, 'scan of CV A');

    const first = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [upload] });
    const retry = await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [upload] });

    expect(retry).toBe(first);
    expect(await storedFile(t, upload)).not.toBeNull();
  });
});

describe('aiJobs.discardUnusedImages', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('deletes the upload of a request aiJobs.create refused', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedUser(t);
    await t.run((ctx) => ctx.db.insert('userLimits', { userId, isBlocked: true, updatedAt: 0 }));
    const upload = await storeImage(t, 'scan of CV A');

    await expect(asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [upload] })).rejects.toThrow();
    const outcome = await asUser.mutation(api.aiJobs.discardUnusedImages, {
      bridgeSecret: BRIDGE_SECRET,
      storageIds: [upload],
    });

    expect(outcome).toEqual({ deleted: 1 });
    expect(await storedFile(t, upload)).toBeNull();
  });

  it('keeps an image a job of the caller references (a create whose response was lost)', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const upload = await storeImage(t, 'scan of CV A');
    await asUser.mutation(api.aiJobs.create, { ...scanExtract, imageStorageIds: [upload] });

    const outcome = await asUser.mutation(api.aiJobs.discardUnusedImages, {
      bridgeSecret: BRIDGE_SECRET,
      storageIds: [upload],
    });

    expect(outcome).toEqual({ deleted: 0 });
    expect(await storedFile(t, upload)).not.toBeNull();
  });

  it('keeps a blob older than the upload claim window: it is not a fresh upload of this request', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const old = await storeImage(t, 'someone else file');
    vi.advanceTimersByTime(UPLOAD_CLAIM_WINDOW_MS + 1);

    const outcome = await asUser.mutation(api.aiJobs.discardUnusedImages, {
      bridgeSecret: BRIDGE_SECRET,
      storageIds: [old],
    });

    expect(outcome).toEqual({ deleted: 0 });
    expect(await storedFile(t, old)).not.toBeNull();
  });

  it('refuses a call without the server bridge secret', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const upload = await storeImage(t, 'scan of CV A');

    await expect(asUser.mutation(api.aiJobs.discardUnusedImages, { storageIds: [upload] })).rejects.toThrow(
      /Unauthorized server-bridge call/,
    );
    expect(await storedFile(t, upload)).not.toBeNull();
  });
});
