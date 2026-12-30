// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { afterResumeAssistInserted } from '../../../convex/lib/featureRows';
import { makeConvexTest } from '../_convex-test-setup';
import { cvAnalysis } from '../../fixtures/ai-output/feature-rows';

describe('data maintenance', () => {
  it('backfills the canonical email key on every user and is idempotent', async () => {
    const t = makeConvexTest();
    const ids = await t.run(async (ctx) => ({
      plain: await ctx.db.insert('users', { email: 'Plain.Person+Tag@Example.com' }),
      normalizedOnly: await ctx.db.insert('users', { normalizedEmail: 'only@example.com' }),
      empty: await ctx.db.insert('users', {}),
      done: await ctx.db.insert('users', { email: 'done@example.com', canonicalEmailKey: 'done@example.com' }),
    }));

    const dryRun = await t.action(internal.dataMaintenance.backfillCanonicalEmailKeys, {});
    expect(dryRun).toMatchObject({ dryRun: true, scanned: 4, eligible: 3, updated: 0, unchanged: 1 });
    expect((await t.run((ctx) => ctx.db.get(ids.plain)))?.canonicalEmailKey).toBeUndefined();

    const executed = await t.action(internal.dataMaintenance.backfillCanonicalEmailKeys, { dryRun: false });
    expect(executed).toMatchObject({ dryRun: false, eligible: 3, updated: 3 });
    const rows = await t.run(async (ctx) => ({
      plain: await ctx.db.get(ids.plain),
      normalizedOnly: await ctx.db.get(ids.normalizedOnly),
      empty: await ctx.db.get(ids.empty),
    }));
    expect(rows.plain?.canonicalEmailKey).toBe('plain.person@example.com');
    expect(rows.normalizedOnly?.canonicalEmailKey).toBe('only@example.com');
    expect(rows.empty?.canonicalEmailKey).toBe('');

    const retry = await t.action(internal.dataMaintenance.backfillCanonicalEmailKeys, {});
    expect(retry).toMatchObject({ eligible: 0, unchanged: 4 });
  });

  it('backfills only unambiguous normalized emails and is idempotent', async () => {
    const t = makeConvexTest();
    const { uniqueId, collisionIds } = await t.run(async (ctx) => {
      const uniqueId = await ctx.db.insert('users', { email: 'Unique@Example.com' });
      const collisionIds = await Promise.all([
        ctx.db.insert('users', { email: 'duplicate@example.com' }),
        ctx.db.insert('users', { email: 'duplicate+tag@example.com' }),
      ]);
      return { uniqueId, collisionIds };
    });

    const dryRun = await t.action(internal.dataMaintenance.backfillNormalizedEmails, {});
    expect(dryRun).toMatchObject({
      dryRun: true,
      scanned: 3,
      eligible: 1,
      updated: 0,
      collisionGroups: 1,
      collisionUsers: 2,
      collisionSkipped: 2,
    });
    expect((await t.run((ctx) => ctx.db.get(uniqueId)))?.normalizedEmail).toBeUndefined();

    const executed = await t.action(internal.dataMaintenance.backfillNormalizedEmails, { dryRun: false });
    expect(executed.updated).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(uniqueId)))?.normalizedEmail).toBe('unique@example.com');
    for (const id of collisionIds) {
      expect((await t.run((ctx) => ctx.db.get(id)))?.normalizedEmail).toBeUndefined();
    }

    const retry = await t.action(internal.dataMaintenance.backfillNormalizedEmails, {});
    expect(retry).toMatchObject({ dryRun: true, eligible: 0, unchanged: 1, collisionSkipped: 2 });
  });

  it('detects email collisions split across claim pages', async () => {
    const t = makeConvexTest();
    // Claim pages hold 200 users; place the two claimants of one canonical
    // inbox on different pages so a per-page collision scan would miss them.
    const { firstClaimantId, lastClaimantId } = await t.run(async (ctx) => {
      const firstClaimantId = await ctx.db.insert('users', { email: 'split.collision@example.com' });
      for (let i = 0; i < 210; i++) {
        await ctx.db.insert('users', { email: `filler-${i}@example.com` });
      }
      const lastClaimantId = await ctx.db.insert('users', { email: 'split.collision+tag@example.com' });
      return { firstClaimantId, lastClaimantId };
    });

    const result = await t.action(internal.dataMaintenance.backfillNormalizedEmails, { dryRun: false });
    expect(result).toMatchObject({
      dryRun: false,
      scanned: 212,
      collisionGroups: 1,
      collisionUsers: 2,
      collisionSkipped: 2,
      updated: 210,
    });
    expect(result.claimPages).toBeGreaterThan(1);
    expect((await t.run((ctx) => ctx.db.get(firstClaimantId)))?.normalizedEmail).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(lastClaimantId)))?.normalizedEmail).toBeUndefined();
  });

  it('reports cross-owner links and clears only dangling job-application references', async () => {
    const t = makeConvexTest();
    const { danglingRoastId, crossOwnerRoastId, crossOwnerJobId } = await t.run(async (ctx) => {
      const firstUserId = await ctx.db.insert('users', { email: 'first@example.com' });
      const secondUserId = await ctx.db.insert('users', { email: 'second@example.com' });
      const deletedJobId = await ctx.db.insert('jobApplications', {
        userId: firstUserId,
        company: 'Deleted',
        role: 'Engineer',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      const crossOwnerJobId = await ctx.db.insert('jobApplications', {
        userId: secondUserId,
        company: 'Other owner',
        role: 'Engineer',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      const danglingRoastId = await ctx.db.insert('cvRoasts', {
        userId: firstUserId,
        cvContent: 'Synthetic',
        brutalityLevel: 'balanced',
        analysis: cvAnalysis,
        jobApplicationId: deletedJobId,
        createdAt: Date.now(),
      });
      const crossOwnerRoastId = await ctx.db.insert('cvRoasts', {
        userId: firstUserId,
        cvContent: 'Synthetic',
        brutalityLevel: 'balanced',
        analysis: cvAnalysis,
        jobApplicationId: crossOwnerJobId,
        createdAt: Date.now(),
      });
      await ctx.db.delete(deletedJobId);
      return { danglingRoastId, crossOwnerRoastId, crossOwnerJobId };
    });

    const dryRun = await t.mutation(internal.dataMaintenance.repairDanglingJobApplicationReferences, {
      tableName: 'cvRoasts',
    });
    expect(dryRun).toMatchObject({ dryRun: true, dangling: 1, crossOwner: 1, cleared: 0 });

    const executed = await t.mutation(internal.dataMaintenance.repairDanglingJobApplicationReferences, {
      tableName: 'cvRoasts',
      dryRun: false,
    });
    expect(executed).toMatchObject({ dangling: 1, crossOwner: 1, cleared: 1 });

    const [dangling, crossOwner] = await t.run((ctx) =>
      Promise.all([ctx.db.get(danglingRoastId), ctx.db.get(crossOwnerRoastId)]),
    );
    expect(dangling?.jobApplicationId).toBeUndefined();
    expect(crossOwner?.jobApplicationId).toBe(crossOwnerJobId);
  });

  it('reconciles derived table counts without touching canonical rows', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'letters@example.com' });
      for (let index = 0; index < 2; index++) {
        await ctx.db.insert('coverLetters', {
          userId,
          company: `Company ${index}`,
          role: 'Engineer',
          tone: 'professional',
          locale: 'es',
          letter: 'Synthetic letter',
          keyMatches: [],
          suggestions: [],
          createdAt: index + 1,
        });
      }
      await ctx.db.insert('tableCounts', {
        tableName: 'coverLetters',
        count: 99,
        updatedAt: 1,
      });
      await ctx.db.insert('tableCounts', {
        tableName: 'coverLetters:user:stale-user',
        count: 5,
        updatedAt: 1,
      });
      return userId;
    });

    const dryRun = await t.mutation(internal.tableCounts.reconcile, {
      tableName: 'coverLetters',
    });
    expect(dryRun).toMatchObject({
      dryRun: true,
      canonicalRows: 2,
      changedKeys: 2,
      patchedKeys: 1,
      insertedKeys: 1,
      staleRecords: 1,
    });

    await t.mutation(internal.tableCounts.reconcile, {
      tableName: 'coverLetters',
      dryRun: false,
    });
    const state = await t.run(async (ctx) => ({
      letters: await ctx.db.query('coverLetters').collect(),
      counts: await ctx.db.query('tableCounts').collect(),
    }));
    expect(state.letters).toHaveLength(2);
    expect(state.counts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tableName: 'coverLetters', count: 2 }),
        expect.objectContaining({ tableName: `coverLetters:user:${userId}`, count: 2 }),
      ]),
    );
    expect(state.counts.some((count) => count.tableName.includes('stale-user'))).toBe(false);

    const retry = await t.mutation(internal.tableCounts.reconcile, {
      tableName: 'coverLetters',
    });
    expect(retry).toMatchObject({ changedKeys: 0, staleRecords: 0, duplicateRecords: 0 });
  });

  it('reconciles the users count without unverified password sign-ups', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'verified@example.com' });
      await ctx.db.insert('users', { email: 'pending@example.com', signupPendingVerification: true });
    });
    await t.mutation(internal.tableCounts.reconcile, { tableName: 'users', dryRun: false });
    const count = await t.run((ctx) =>
      ctx.db
        .query('tableCounts')
        .withIndex('by_tableName', (q) => q.eq('tableName', 'users'))
        .first(),
    );
    expect(count?.count).toBe(1);
  });

  it('counts Mi CV assists per user without CV extractions, so the admin column reads the uses', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'assists@example.com' });
      for (const kind of ['improve', 'tailor', 'extract'] as const) {
        await ctx.db.insert('resumeAssists', { userId: id, target: 'summary', kind, createdAt: 1 });
      }
      return id;
    });
    await t.mutation(internal.tableCounts.reconcile, { tableName: 'resumeAssists', dryRun: false });
    const counts = await t.run(async (ctx) =>
      Object.fromEntries((await ctx.db.query('tableCounts').collect()).map((row) => [row.tableName, row.count])),
    );
    expect(counts).toMatchObject({ resumeAssists: 2, [`resumeAssists:user:${userId}`]: 2 });

    await t.run(async (ctx) => {
      await afterResumeAssistInserted(ctx, { userId, kind: 'extract' });
      await afterResumeAssistInserted(ctx, { userId, kind: 'questions' });
    });
    const after = await t.run((ctx) =>
      ctx.db
        .query('tableCounts')
        .withIndex('by_tableName', (q) => q.eq('tableName', `resumeAssists:user:${userId}`))
        .first(),
    );
    expect(after?.count).toBe(3);
  });

  it('removes only ephemeral metadata for blobs that are already missing', async () => {
    const t = makeConvexTest();
    const state = await t.run(async (ctx) => {
      const store = () =>
        ctx.storage.store(new NodeBlob(['synthetic audio'], { type: 'audio/mpeg' }) as unknown as Blob);
      const userId = await ctx.db.insert('users', { email: 'audio-maintenance@example.com' });
      const validTtsStorageId = await store();
      const missingTtsStorageId = await store();
      const validOwnerStorageId = await store();
      const missingOwnerStorageId = await store();
      const validTtsId = await ctx.db.insert('ttsCache', {
        hash: 'valid-cache',
        audioStorageId: validTtsStorageId,
        locale: 'es',
        voice: 'alloy',
        createdAt: 1,
      });
      const missingTtsId = await ctx.db.insert('ttsCache', {
        hash: 'missing-cache',
        audioStorageId: missingTtsStorageId,
        locale: 'es',
        voice: 'alloy',
        createdAt: 1,
      });
      const validOwnerId = await ctx.db.insert('audioOwners', {
        storageId: validOwnerStorageId,
        userId,
        createdAt: 1,
      });
      const missingOwnerId = await ctx.db.insert('audioOwners', {
        storageId: missingOwnerStorageId,
        userId,
        createdAt: 1,
      });
      await ctx.storage.delete(missingTtsStorageId);
      await ctx.storage.delete(missingOwnerStorageId);
      return { validTtsId, missingTtsId, validOwnerId, missingOwnerId };
    });

    for (const tableName of ['ttsCache', 'audioOwners'] as const) {
      const dryRun = await t.mutation(internal.dataMaintenance.repairMissingEphemeralStorageReferences, {
        tableName,
      });
      expect(dryRun).toMatchObject({ dryRun: true, scanned: 2, missing: 1, deleted: 0 });

      const executed = await t.mutation(internal.dataMaintenance.repairMissingEphemeralStorageReferences, {
        tableName,
        dryRun: false,
      });
      expect(executed).toMatchObject({ dryRun: false, missing: 1, deleted: 1 });

      const retry = await t.mutation(internal.dataMaintenance.repairMissingEphemeralStorageReferences, {
        tableName,
      });
      expect(retry).toMatchObject({ dryRun: true, scanned: 1, missing: 0, deleted: 0 });
    }

    const rows = await t.run((ctx) =>
      Promise.all([
        ctx.db.get(state.validTtsId),
        ctx.db.get(state.missingTtsId),
        ctx.db.get(state.validOwnerId),
        ctx.db.get(state.missingOwnerId),
      ]),
    );
    expect(rows).toEqual([
      expect.objectContaining({ _id: state.validTtsId }),
      null,
      expect.objectContaining({ _id: state.validOwnerId }),
      null,
    ]);
  });

  it('clears only user profile-image pointers whose blobs are already missing', async () => {
    const t = makeConvexTest();
    const state = await t.run(async (ctx) => {
      const store = () =>
        ctx.storage.store(new NodeBlob(['synthetic image'], { type: 'image/png' }) as unknown as Blob);
      const validStorageId = await store();
      const missingStorageId = await store();
      const validUserId = await ctx.db.insert('users', {
        email: 'valid-profile-image@example.com',
        profileImageId: validStorageId,
      });
      const missingUserId = await ctx.db.insert('users', {
        email: 'missing-profile-image@example.com',
        profileImageId: missingStorageId,
      });
      await ctx.storage.delete(missingStorageId);
      return { validStorageId, missingStorageId, validUserId, missingUserId };
    });

    const dryRun = await t.mutation(internal.dataMaintenance.repairMissingUserProfileImageReferences, {});
    expect(dryRun).toMatchObject({
      dryRun: true,
      scanned: 2,
      referenced: 2,
      missing: 1,
      cleared: 0,
    });
    expect((await t.run((ctx) => ctx.db.get(state.missingUserId)))?.profileImageId).toBe(state.missingStorageId);

    const executed = await t.mutation(internal.dataMaintenance.repairMissingUserProfileImageReferences, {
      dryRun: false,
    });
    expect(executed).toMatchObject({ dryRun: false, referenced: 2, missing: 1, cleared: 1 });

    const [validUser, repairedUser, validBlob] = await t.run(async (ctx) =>
      Promise.all([
        ctx.db.get(state.validUserId),
        ctx.db.get(state.missingUserId),
        ctx.storage.get(state.validStorageId).then(Boolean),
      ]),
    );
    expect(validUser?.profileImageId).toBe(state.validStorageId);
    expect(repairedUser?.profileImageId).toBeUndefined();
    expect(validBlob).toBe(true);

    const retry = await t.mutation(internal.dataMaintenance.repairMissingUserProfileImageReferences, {});
    expect(retry).toMatchObject({ dryRun: true, scanned: 2, referenced: 1, missing: 0, cleared: 0 });
  });

  it('prevents missing audio claims and self-heals a broken TTS cache entry', async () => {
    const t = makeConvexTest();
    const { userId, missingStorageId, cacheId, replacementStorageId } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'audio-runtime@example.com' });
      const missingStorageId = await ctx.storage.store(
        new NodeBlob(['missing'], { type: 'audio/mpeg' }) as unknown as Blob,
      );
      const cacheId = await ctx.db.insert('ttsCache', {
        hash: 'repairable-cache',
        audioStorageId: missingStorageId,
        locale: 'es',
        voice: 'alloy',
        createdAt: 1,
      });
      await ctx.storage.delete(missingStorageId);
      const replacementStorageId = await ctx.storage.store(
        new NodeBlob(['replacement'], { type: 'audio/mpeg' }) as unknown as Blob,
      );
      return { userId, missingStorageId, cacheId, replacementStorageId };
    });

    await expect(
      t.mutation(internal.transcriptionUsage.reserve, { userId, storageId: missingStorageId, declaredSeconds: 5 }),
    ).rejects.toThrow(/invalid_audio/);
    expect(await t.run((ctx) => ctx.db.query('audioOwners').collect())).toHaveLength(0);

    const returned = await t.mutation(internal.ttsQueries.insertCacheEntry, {
      hash: 'repairable-cache',
      audioStorageId: replacementStorageId,
      locale: 'es',
      voice: 'alloy',
    });
    expect(returned).toEqual({ cacheId, audioStorageId: replacementStorageId });
    const repaired = await t.run((ctx) => ctx.db.get(cacheId));
    expect(repaired?.audioStorageId).toBe(replacementStorageId);
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(replacementStorageId)))).toBe(true);
  });

  it('returns the surviving TTS blob when a concurrent cache insert loses the race', async () => {
    const t = makeConvexTest();
    const { cacheId, existingStorageId, duplicateStorageId } = await t.run(async (ctx) => {
      const existingStorageId = await ctx.storage.store(
        new NodeBlob(['existing'], { type: 'audio/mpeg' }) as unknown as Blob,
      );
      const duplicateStorageId = await ctx.storage.store(
        new NodeBlob(['duplicate'], { type: 'audio/mpeg' }) as unknown as Blob,
      );
      const cacheId = await ctx.db.insert('ttsCache', {
        hash: 'concurrent-cache',
        audioStorageId: existingStorageId,
        locale: 'es',
        voice: 'alloy',
        createdAt: 1,
      });
      return { cacheId, existingStorageId, duplicateStorageId };
    });

    const returned = await t.mutation(internal.ttsQueries.insertCacheEntry, {
      hash: 'concurrent-cache',
      audioStorageId: duplicateStorageId,
      locale: 'es',
      voice: 'alloy',
    });

    expect(returned).toEqual({ cacheId, audioStorageId: existingStorageId });
    const storageState = await t.run(async (ctx) => ({
      existing: Boolean(await ctx.storage.get(existingStorageId)),
      duplicate: Boolean(await ctx.storage.get(duplicateStorageId)),
    }));
    expect(storageState).toEqual({ existing: true, duplicate: false });
  });
});

describe('eraseNewsletterSubscriber', () => {
  it('reports in dry run and deletes subscriber plus both token kinds when confirmed', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', { email: 'gone@example.com', status: 'active', subscribedAt: 1 });
      await ctx.db.insert('newsletterSubscribers', { email: 'stay@example.com', status: 'active', subscribedAt: 1 });
      await ctx.db.insert('newsletterConfirmTokens', {
        email: 'gone@example.com',
        token: 'c1',
        locale: 'es',
        createdAt: 1,
        expiresAt: 2,
        used: true,
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'gone@example.com',
        token: 'u1',
        createdAt: 1,
        used: false,
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'stay@example.com',
        token: 'u2',
        createdAt: 1,
        used: false,
      });
    });

    const dry = await t.mutation(internal.dataMaintenance.eraseNewsletterSubscriber, { email: 'Gone@Example.com' });
    expect(dry).toEqual({ dryRun: true, subscribers: 1, confirmTokens: 1, unsubscribeTokens: 1 });
    expect(await t.run((ctx) => ctx.db.query('newsletterSubscribers').collect())).toHaveLength(2);

    const real = await t.mutation(internal.dataMaintenance.eraseNewsletterSubscriber, {
      email: 'gone@example.com',
      dryRun: false,
    });
    expect(real.dryRun).toBe(false);
    const left = await t.run(async (ctx) => ({
      subs: (await ctx.db.query('newsletterSubscribers').collect()).map((r) => r.email),
      confirm: await ctx.db.query('newsletterConfirmTokens').collect(),
      unsub: (await ctx.db.query('newsletterUnsubscribeTokens').collect()).map((r) => r.email),
    }));
    expect(left.subs).toEqual(['stay@example.com']);
    expect(left.confirm).toEqual([]);
    expect(left.unsub).toEqual(['stay@example.com']);
  });

  it('refuses, erasing nothing, when an email has more rows than one call takes', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 1001; i++) {
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email: 'many@example.com',
          token: `u${i}`,
          createdAt: 1,
          used: false,
        });
      }
    });
    await expect(
      t.mutation(internal.dataMaintenance.eraseNewsletterSubscriber, { email: 'many@example.com', dryRun: false }),
    ).rejects.toThrow(/More than 1000 newsletterUnsubscribeTokens rows/);
    expect(await t.run((ctx) => ctx.db.query('newsletterUnsubscribeTokens').collect())).toHaveLength(1001);
  });
});
