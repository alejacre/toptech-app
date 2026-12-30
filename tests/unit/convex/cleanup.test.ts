// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import type { FunctionArgs } from 'convex/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

const UNIQUE_ORPHAN_CONFIRMATION = 'DELETE_REVIEWED_UNIQUE_ORPHANS' as const;

afterEach(() => {
  vi.useRealTimers();
});

describe('cleanupOrphanedFiles', () => {
  it('defaults to dry-run and preserves every audio storage reference', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const ids = await t.run(async (ctx) => {
      const store = () =>
        ctx.storage.store(new NodeBlob(['synthetic audio'], { type: 'audio/mpeg' }) as unknown as Blob);
      const tts = await store();
      const interview = await store();
      const asr = await store();
      const ownerOnly = await store();
      const missingTts = await store();
      const orphan = await store();
      const userId = await ctx.db.insert('users', { email: 'audio-owner@example.com' });

      await ctx.db.insert('ttsCache', {
        hash: 'tts-hash',
        audioStorageId: tts,
        locale: 'es',
        voice: 'test',
        createdAt: Date.now(),
      });
      await ctx.db.insert('ttsCache', {
        hash: 'missing-tts-hash',
        audioStorageId: missingTts,
        locale: 'es',
        voice: 'test',
        createdAt: Date.now(),
      });
      await ctx.db.insert('mockInterviews', {
        userId,
        company: 'general',
        question: 'Tell me about yourself.',
        questionCategory: 'general',
        userResponse: 'Synthetic response',
        responseMethod: 'voice',
        audioStorageId: interview,
        feedbackLevel: 'honest',
        analysis: {
          overallScore: 80,
          percentile: 'top 20%',
          verdict: 'Clear',
          contentAnalysis: { score: 80, relevance: 'good', depth: 'good', examples: 'good', feedback: [] },
          structureAnalysis: { score: 80, starMethod: 'good', clarity: 'good', flow: 'good', feedback: [] },
          impactAnalysis: { score: 80, metrics: 'good', results: 'good', learnings: 'good', feedback: [] },
          companyFitAnalysis: { score: 80, alignment: 'good', values: [], feedback: [] },
          improvements: [],
          improvedResponse: 'Synthetic improved response',
          actionItems: [],
        },
        createdAt: Date.now(),
      });
      await ctx.db.insert('asrEvalSamples', {
        label: 'Synthetic sample',
        locale: 'es',
        audioStorageId: asr,
        groundTruthTranscript: 'Synthetic transcript',
        createdAt: Date.now(),
      });
      await ctx.db.insert('audioOwners', {
        storageId: ownerOnly,
        userId,
        createdAt: Date.now(),
      });
      await ctx.storage.delete(missingTts);

      const orphanMetadata = await ctx.db.system.get(orphan);
      if (!orphanMetadata) throw new Error('Synthetic orphan metadata missing');

      return {
        tts,
        interview,
        asr,
        ownerOnly,
        orphan,
        orphanReview: {
          storageId: orphan,
          retainedStorageId: tts,
          size: orphanMetadata.size,
          sha256: orphanMetadata.sha256,
        },
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    const dryRun = await t.action(internal.cleanup.cleanupOrphanedFiles, {});
    expect(dryRun).toMatchObject({
      dryRun: true,
      candidateFiles: 1,
      deletedFiles: 0,
      missingReferencedFiles: 1,
      missingReferencesBySource: {
        ttsCache: 1,
      },
    });

    const afterDryRun = await t.run(async (ctx) =>
      Promise.all(
        [ids.tts, ids.interview, ids.asr, ids.ownerOnly, ids.orphan].map(async (id) =>
          Boolean(await ctx.storage.get(id)),
        ),
      ),
    );
    expect(afterDryRun).toEqual([true, true, true, true, true]);

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        dryRun: false,
        reviewedFiles: [ids.orphanReview],
      }),
    ).rejects.toThrow('Refusing storage deletion while referenced files are missing');

    await t.run(async (ctx) => {
      const missing = await ctx.db
        .query('ttsCache')
        .withIndex('by_hash', (q) => q.eq('hash', 'missing-tts-hash'))
        .unique();
      if (missing) await ctx.db.delete(missing._id);
    });

    await expect(t.action(internal.cleanup.cleanupOrphanedFiles, { dryRun: false })).rejects.toThrow(
      'Destructive storage cleanup requires reviewedFiles',
    );

    const reviewedDryRun = await t.action(internal.cleanup.cleanupOrphanedFiles, {
      reviewedFiles: [ids.orphanReview],
    });
    expect(reviewedDryRun).toMatchObject({
      dryRun: true,
      candidateFiles: 1,
      reviewedCandidateFiles: 1,
      unreviewedCandidateFiles: 0,
      deletedFiles: 0,
    });

    const executed = await t.action(internal.cleanup.cleanupOrphanedFiles, {
      dryRun: false,
      reviewedFiles: [ids.orphanReview],
    });
    expect(executed).toMatchObject({
      dryRun: false,
      candidateFiles: 1,
      reviewedCandidateFiles: 1,
      unreviewedCandidateFiles: 0,
      deletedFiles: 1,
      missingReferencedFiles: 0,
    });

    const afterExecution = await t.run(async (ctx) =>
      Promise.all(
        [ids.tts, ids.interview, ids.asr, ids.ownerOnly, ids.orphan].map(async (id) =>
          Boolean(await ctx.storage.get(id)),
        ),
      ),
    );
    expect(afterExecution).toEqual([true, true, true, true, false]);
  });

  it('requires explicit confirmation before deleting an exact reviewed unique orphan', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const file = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(
        new NodeBlob(['synthetic unique orphan PDF'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const metadata = await ctx.db.system.get(storageId);
      if (!metadata) throw new Error('Synthetic unique orphan metadata missing');
      return {
        storageId,
        size: metadata.size,
        sha256: metadata.sha256,
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedUniqueFiles: [file],
      }),
    ).rejects.toThrow('Unique orphan deletion requires explicit confirmation');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION,
      }),
    ).rejects.toThrow('Unique orphan confirmation requires reviewedUniqueFiles');

    const dryRun = await t.action(internal.cleanup.cleanupOrphanedFiles, {
      reviewedUniqueFiles: [file],
      confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION,
    });
    expect(dryRun).toMatchObject({
      dryRun: true,
      candidateFiles: 1,
      reviewedCandidateFiles: 1,
      unreviewedCandidateFiles: 0,
      deletedFiles: 0,
    });
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(file.storageId)))).toBe(true);

    const executed = await t.action(internal.cleanup.cleanupOrphanedFiles, {
      dryRun: false,
      reviewedUniqueFiles: [file],
      confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION,
    });
    expect(executed).toMatchObject({
      dryRun: false,
      candidateFiles: 1,
      reviewedCandidateFiles: 1,
      unreviewedCandidateFiles: 0,
      deletedFiles: 1,
      missingReferencedFiles: 0,
    });
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(file.storageId)))).toBe(false);

    const finalAudit = await t.action(internal.cleanup.cleanupOrphanedFiles, {});
    expect(finalAudit).toMatchObject({
      candidateFiles: 0,
      reviewedCandidateFiles: 0,
      unreviewedCandidateFiles: 0,
      deletedFiles: 0,
    });
  });

  it('rejects unique-orphan reviews for referenced, recent, duplicate, or mismatched files', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const files = await t.run(async (ctx) => {
      const store = (contents: string) =>
        ctx.storage.store(new NodeBlob([contents], { type: 'application/pdf' }) as unknown as Blob);
      const referenced = await store('synthetic referenced unique PDF');
      const duplicate = await store('synthetic duplicate PDF');
      const duplicateCopy = await store('synthetic duplicate PDF');
      const unique = await store('synthetic unique PDF');
      await ctx.db.insert('users', { email: 'unique-review@example.com', profileImageId: referenced });
      await ctx.db.insert('users', { email: 'duplicate-copy@example.com', profileImageId: duplicateCopy });

      const review = async (storageId: typeof unique) => {
        const metadata = await ctx.db.system.get(storageId);
        if (!metadata) throw new Error('Synthetic unique review metadata missing');
        return { storageId, size: metadata.size, sha256: metadata.sha256 };
      };

      const duplicateReview = await review(duplicate);
      return {
        referencedReview: await review(referenced),
        duplicateReview,
        duplicateBackedReview: { ...duplicateReview, retainedStorageId: duplicateCopy },
        duplicateCopy,
        uniqueReview: await review(unique),
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    const recentReview = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(
        new NodeBlob(['synthetic recent unique PDF'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const metadata = await ctx.db.system.get(storageId);
      if (!metadata) throw new Error('Synthetic recent unique metadata missing');
      return { storageId, size: metadata.size, sha256: metadata.sha256 };
    });

    const confirm = { confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION } as const;

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedUniqueFiles: [files.referencedReview],
        ...confirm,
      }),
    ).rejects.toThrow('Reviewed unique storage file is now referenced');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedUniqueFiles: [recentReview],
        ...confirm,
      }),
    ).rejects.toThrow('Reviewed unique storage file is not old enough for deletion');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedUniqueFiles: [files.duplicateReview],
        ...confirm,
      }),
    ).rejects.toThrow('Reviewed unique storage file has an exact duplicate');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [files.duplicateBackedReview],
        reviewedUniqueFiles: [files.duplicateReview],
        ...confirm,
      }),
    ).rejects.toThrow('Reviewed storage selections contain duplicate storage IDs');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedUniqueFiles: [{ ...files.uniqueReview, size: files.uniqueReview.size + 1 }],
        ...confirm,
      }),
    ).rejects.toThrow('Reviewed unique storage file metadata does not match the current file');

    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(files.duplicateCopy)))).toBe(true);
  });

  it('deletes only the exact reviewed candidates and preserves other orphans', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const files = await t.run(async (ctx) => {
      const store = (contents: string) =>
        ctx.storage.store(new NodeBlob([contents], { type: 'application/pdf' }) as unknown as Blob);
      const first = await store('synthetic reviewed PDF one');
      const firstRetained = await store('synthetic reviewed PDF one');
      const second = await store('synthetic reviewed PDF two');
      const secondRetained = await store('synthetic reviewed PDF two');
      const preserved = await store('synthetic distinct PDF');
      await ctx.db.insert('users', {
        email: 'first-retained@example.com',
        profileImageId: firstRetained,
      });
      await ctx.db.insert('users', {
        email: 'second-retained@example.com',
        profileImageId: secondRetained,
      });

      const review = async (storageId: typeof first, retainedStorageId: typeof first) => {
        const metadata = await ctx.db.system.get(storageId);
        if (!metadata) throw new Error('Synthetic storage metadata missing');
        return {
          storageId,
          retainedStorageId,
          size: metadata.size,
          sha256: metadata.sha256,
        };
      };

      return {
        first,
        firstRetained,
        second,
        secondRetained,
        preserved,
        reviewedFiles: [await review(first, firstRetained), await review(second, secondRetained)],
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    const dryRun = await t.action(internal.cleanup.cleanupOrphanedFiles, {
      reviewedFiles: files.reviewedFiles,
    });
    expect(dryRun).toMatchObject({
      dryRun: true,
      candidateFiles: 3,
      reviewedCandidateFiles: 2,
      unreviewedCandidateFiles: 1,
      deletedFiles: 0,
      missingReferencedFiles: 0,
    });

    const executed = await t.action(internal.cleanup.cleanupOrphanedFiles, {
      dryRun: false,
      reviewedFiles: files.reviewedFiles,
    });
    expect(executed).toMatchObject({
      dryRun: false,
      candidateFiles: 3,
      reviewedCandidateFiles: 2,
      unreviewedCandidateFiles: 1,
      deletedFiles: 2,
      missingReferencedFiles: 0,
    });

    const afterExecution = await t.run(async (ctx) =>
      Promise.all(
        [files.first, files.firstRetained, files.second, files.secondRetained, files.preserved].map(async (id) =>
          Boolean(await ctx.storage.get(id)),
        ),
      ),
    );
    expect(afterExecution).toEqual([false, true, false, true, true]);

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: files.reviewedFiles,
      }),
    ).rejects.toThrow('Reviewed storage file is missing');

    const finalAudit = await t.action(internal.cleanup.cleanupOrphanedFiles, {});
    expect(finalAudit).toMatchObject({
      candidateFiles: 1,
      reviewedCandidateFiles: 0,
      unreviewedCandidateFiles: 1,
      deletedFiles: 0,
      missingReferencedFiles: 0,
    });
  });

  it('rejects duplicate, referenced, recent, or metadata-mismatched selections', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const files = await t.run(async (ctx) => {
      const store = (contents: string) =>
        ctx.storage.store(new NodeBlob([contents], { type: 'application/pdf' }) as unknown as Blob);
      const referenced = await store('synthetic exact duplicate PDF');
      const retained = await store('synthetic exact duplicate PDF');
      const orphan = await store('synthetic exact duplicate PDF');
      const unreferencedRetained = await store('synthetic exact duplicate PDF');
      const mismatchedRetained = await store('synthetic different PDF');
      await ctx.db.insert('users', {
        email: 'storage-review@example.com',
        profileImageId: referenced,
      });
      await ctx.db.insert('users', {
        email: 'retained-review@example.com',
        profileImageId: retained,
      });
      await ctx.db.insert('users', {
        email: 'mismatched-retained@example.com',
        profileImageId: mismatchedRetained,
      });

      const review = async (storageId: typeof referenced, retainedStorageId: typeof referenced) => {
        const metadata = await ctx.db.system.get(storageId);
        if (!metadata) throw new Error('Synthetic storage metadata missing');
        return {
          storageId,
          retainedStorageId,
          size: metadata.size,
          sha256: metadata.sha256,
        };
      };

      return {
        retained,
        referencedReview: await review(referenced, retained),
        orphanReview: await review(orphan, retained),
        unreferencedRetainedReview: await review(orphan, unreferencedRetained),
        mismatchedRetainedReview: await review(orphan, mismatchedRetained),
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    const recentReview = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(
        new NodeBlob(['synthetic exact duplicate PDF'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const metadata = await ctx.db.system.get(storageId);
      if (!metadata) throw new Error('Synthetic recent metadata missing');
      return {
        storageId,
        retainedStorageId: files.retained,
        size: metadata.size,
        sha256: metadata.sha256,
      };
    });

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [files.orphanReview, files.orphanReview],
      }),
    ).rejects.toThrow('reviewedFiles contains duplicate storage IDs');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [files.referencedReview],
      }),
    ).rejects.toThrow('Reviewed storage file is now referenced');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [recentReview],
      }),
    ).rejects.toThrow('Reviewed storage file is not old enough for deletion');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [files.unreferencedRetainedReview],
      }),
    ).rejects.toThrow('Retained storage duplicate is no longer referenced');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [files.mismatchedRetainedReview],
      }),
    ).rejects.toThrow('Retained storage duplicate is not an exact match');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [
          {
            ...files.orphanReview,
            retainedStorageId: files.orphanReview.storageId,
          },
        ],
      }),
    ).rejects.toThrow('reviewedFiles must retain a different, unselected duplicate');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [{ ...files.orphanReview, size: files.orphanReview.size + 1 }],
      }),
    ).rejects.toThrow('Reviewed storage file metadata does not match the current file');

    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        reviewedFiles: [{ ...files.orphanReview, sha256: 'different-sha256' }],
      }),
    ).rejects.toThrow('Reviewed storage file metadata does not match the current file');
  });

  it('validates the whole reviewed set before deleting any file', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const files = await t.run(async (ctx) => {
      const first = await ctx.storage.store(
        new NodeBlob(['synthetic atomic PDF one'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const firstRetained = await ctx.storage.store(
        new NodeBlob(['synthetic atomic PDF one'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const second = await ctx.storage.store(
        new NodeBlob(['synthetic atomic PDF two'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const secondRetained = await ctx.storage.store(
        new NodeBlob(['synthetic atomic PDF two'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const unique = await ctx.storage.store(
        new NodeBlob(['synthetic atomic unique PDF'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const firstMetadata = await ctx.db.system.get(first);
      const secondMetadata = await ctx.db.system.get(second);
      const uniqueMetadata = await ctx.db.system.get(unique);
      if (!firstMetadata || !secondMetadata || !uniqueMetadata) throw new Error('Synthetic storage metadata missing');
      return {
        first,
        firstRetained,
        second,
        secondRetained,
        unique,
        uniqueReview: {
          storageId: unique,
          size: uniqueMetadata.size,
          sha256: uniqueMetadata.sha256,
        },
        reviewedFiles: [
          {
            storageId: first,
            retainedStorageId: firstRetained,
            size: firstMetadata.size,
            sha256: firstMetadata.sha256,
          },
          {
            storageId: second,
            retainedStorageId: secondRetained,
            size: secondMetadata.size,
            sha256: secondMetadata.sha256,
          },
        ],
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    await expect(
      t.mutation(internal.cleanup.deleteStorageCandidates, {
        reviewedFiles: [files.reviewedFiles[0], { ...files.reviewedFiles[1], sha256: 'different-sha256' }],
        cutoff: Date.now() - 24 * 60 * 60 * 1000,
      }),
    ).rejects.toThrow('Reviewed storage file metadata changed before deletion');

    const afterFailure = await t.run(async (ctx) =>
      Promise.all(
        [files.first, files.firstRetained, files.second, files.secondRetained].map(async (id) =>
          Boolean(await ctx.storage.get(id)),
        ),
      ),
    );
    expect(afterFailure).toEqual([true, true, true, true]);

    await expect(
      t.mutation(internal.cleanup.deleteStorageCandidates, {
        reviewedFiles: [files.reviewedFiles[0]],
        reviewedUniqueFiles: [{ ...files.uniqueReview, sha256: 'different-sha256' }],
        confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION,
        cutoff: Date.now() - 24 * 60 * 60 * 1000,
      }),
    ).rejects.toThrow('Reviewed unique storage file metadata changed before deletion');

    const afterMixedFailure = await t.run(async (ctx) =>
      Promise.all(
        [files.first, files.firstRetained, files.unique].map(async (id) => Boolean(await ctx.storage.get(id))),
      ),
    );
    expect(afterMixedFailure).toEqual([true, true, true]);
  });

  it('returns a bounded read-only manifest with exact candidate metadata', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const expected = await t.run(async (ctx) => {
      const rows = [];
      for (const contents of ['manifest-one', 'manifest-two', 'manifest-three']) {
        const storageId = await ctx.storage.store(
          new NodeBlob([contents], { type: 'application/pdf' }) as unknown as Blob,
        );
        const metadata = await ctx.db.system.get(storageId);
        if (!metadata) throw new Error('Synthetic manifest metadata missing');
        rows.push({
          storageId,
          creationTime: metadata._creationTime,
          size: metadata.size,
          sha256: metadata.sha256,
          contentType: metadata.contentType,
        });
      }
      return rows;
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    const result = await t.action(internal.cleanup.cleanupOrphanedFiles, { candidateManifestLimit: 2 });

    expect(result).toMatchObject({
      dryRun: true,
      candidateFiles: 3,
      deletedFiles: 0,
      candidateManifestTruncated: true,
    });
    expect(result.candidateManifest).toHaveLength(2);
    const expectedById = new Map(expected.map((row) => [row.storageId.toString(), row]));
    for (const candidate of result.candidateManifest ?? []) {
      expect(candidate).toEqual(expectedById.get(candidate.storageId.toString()));
    }
    expect(
      await t.run(async (ctx) =>
        Promise.all(expected.map(({ storageId }) => ctx.storage.get(storageId).then((file) => Boolean(file)))),
      ),
    ).toEqual([true, true, true]);
  });

  it('rejects destructive or malformed candidate-manifest requests without deleting', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const files = await t.run(async (ctx) => {
      const orphan = await ctx.storage.store(
        new NodeBlob(['manifest duplicate'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const retained = await ctx.storage.store(
        new NodeBlob(['manifest duplicate'], { type: 'application/pdf' }) as unknown as Blob,
      );
      const userId = await ctx.db.insert('users', { email: 'manifest-retained@example.com', profileImageId: retained });
      const metadata = await ctx.db.system.get(orphan);
      if (!metadata || !userId) throw new Error('Synthetic manifest review metadata missing');
      return {
        orphan,
        retained,
        review: {
          storageId: orphan,
          retainedStorageId: retained,
          size: metadata.size,
          sha256: metadata.sha256,
        },
      };
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        candidateManifestLimit: 1,
        dryRun: false,
        reviewedFiles: [files.review],
      }),
    ).rejects.toThrow('Candidate manifest mode is read-only');
    await expect(
      t.action(internal.cleanup.cleanupOrphanedFiles, {
        candidateManifestLimit: 1,
        reviewedFiles: [files.review],
      }),
    ).rejects.toThrow('Candidate manifest mode cannot include deletion selections');
    for (const invalidLimit of [0, 51, 1.5]) {
      await expect(
        t.action(internal.cleanup.cleanupOrphanedFiles, { candidateManifestLimit: invalidLimit }),
      ).rejects.toThrow('candidateManifestLimit must be an integer between 1 and 50');
    }

    expect(
      await t.run(async (ctx) =>
        Promise.all([files.orphan, files.retained].map((storageId) => ctx.storage.get(storageId).then(Boolean))),
      ),
    ).toEqual([true, true]);
  });

  it('reads large aiJobs collections through bounded pages', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
    const t = makeConvexTest();

    const referenced = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'storage-pagination@example.com' });
      const storageId = await ctx.storage.store(
        new NodeBlob(['synthetic image'], { type: 'image/png' }) as unknown as Blob,
      );

      for (let index = 0; index < 11; index++) {
        await ctx.db.insert('aiJobs', {
          userId,
          type: 'linkedin',
          status: 'completed',
          systemPrompt: 'Synthetic prompt',
          userMessage: 'Synthetic message',
          toolDefinition: '{}',
          toolChoiceType: 'any',
          model: 'synthetic-model',
          maxTokens: 100,
          temperature: 0,
          imageStorageIds: index === 10 ? [storageId] : undefined,
          result: { index },
          createdAt: Date.now(),
          completedAt: Date.now(),
        });
      }

      return storageId;
    });

    vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
    const result = await t.action(internal.cleanup.cleanupOrphanedFiles, {});

    expect(result).toMatchObject({
      dryRun: true,
      candidateFiles: 0,
      missingReferencedFiles: 0,
      referencePagesBySource: {
        aiJobs: 2,
      },
      referenceRowsBySource: {
        aiJobs: 11,
      },
    });
    expect(await t.run(async (ctx) => Boolean(await ctx.storage.get(referenced)))).toBe(true);
  });
});

/**
 * Old files (stored before the cutoff) and recent ones (after it). Every review
 * entry is otherwise valid, so each case below fails on exactly one re-check.
 */
async function storeDeletionFixture() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-08-20T00:00:00Z'));
  const t = makeConvexTest();
  const store = (contents: string) =>
    t.run((ctx) => ctx.storage.store(new NodeBlob([contents], { type: 'application/pdf' }) as unknown as Blob));
  const review = (storageId: Id<'_storage'>) =>
    t.run(async (ctx) => {
      const metadata = await ctx.db.system.get(storageId);
      if (!metadata) throw new Error('Synthetic storage metadata missing');
      return { storageId, size: metadata.size, sha256: metadata.sha256 };
    });

  const orphan = await review(await store('synthetic duplicate PDF'));
  const retained = await review(await store('synthetic duplicate PDF'));
  // Same length as the duplicate, different bytes: only the sha256 tells them apart.
  const differentRetained = await store('synthetic different PDF');
  const deletedRetained = await store('synthetic duplicate PDF');
  await t.run((ctx) => ctx.storage.delete(deletedRetained));
  const unique = await review(await store('synthetic unique PDF'));
  const bulkUnique = [];
  for (let index = 0; index < 50; index++) bulkUnique.push(await review(await store(`synthetic bulk PDF ${index}`)));

  vi.setSystemTime(new Date('2026-08-22T00:00:00Z'));
  const recentDuplicate = await review(await store('synthetic duplicate PDF'));
  const recentUnique = await review(await store('synthetic recent unique PDF'));

  return {
    t,
    cutoff: Date.now() - 24 * 60 * 60 * 1000,
    orphan,
    retained,
    differentRetained,
    deletedRetained,
    unique,
    bulkUnique,
    recentDuplicate,
    recentUnique,
    liveFiles: [orphan, retained, unique, ...bulkUnique, recentDuplicate, recentUnique]
      .map((file) => file.storageId)
      .concat(differentRetained),
  };
}

type DeletionFixture = Awaited<ReturnType<typeof storeDeletionFixture>>;
type DeletionSelection = Omit<FunctionArgs<typeof internal.cleanup.deleteStorageCandidates>, 'cutoff'>;

const DELETION_REFUSALS: [string, (f: DeletionFixture) => DeletionSelection, string][] = [
  ['an empty set', () => ({ reviewedFiles: [] }), 'Storage deletion requires a bounded reviewed file set'],
  [
    '51 files across both lists',
    (f) => ({
      reviewedFiles: [{ ...f.orphan, retainedStorageId: f.retained.storageId }],
      reviewedUniqueFiles: f.bulkUnique,
      confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION,
    }),
    'Storage deletion requires a bounded reviewed file set',
  ],
  [
    'unique files without the confirmation literal',
    (f) => ({ reviewedFiles: [], reviewedUniqueFiles: [f.unique] }),
    'Unique orphan deletion requires explicit confirmation',
  ],
  [
    'the same file listed twice',
    (f) => ({
      reviewedFiles: [
        { ...f.orphan, retainedStorageId: f.retained.storageId },
        { ...f.orphan, retainedStorageId: f.retained.storageId },
      ],
    }),
    'reviewedFiles contains duplicate storage IDs',
  ],
  [
    'a file retained as its own duplicate',
    (f) => ({ reviewedFiles: [{ ...f.orphan, retainedStorageId: f.orphan.storageId }] }),
    'reviewedFiles must retain a different, unselected duplicate',
  ],
  [
    'two copies that retain each other',
    (f) => ({
      reviewedFiles: [
        { ...f.orphan, retainedStorageId: f.retained.storageId },
        { ...f.retained, retainedStorageId: f.orphan.storageId },
      ],
    }),
    'reviewedFiles must retain a different, unselected duplicate',
  ],
  [
    'a file created after the cutoff',
    (f) => ({ reviewedFiles: [{ ...f.recentDuplicate, retainedStorageId: f.retained.storageId }] }),
    'Reviewed storage file is missing or no longer old enough',
  ],
  [
    'a retained copy whose blob was deleted',
    (f) => ({ reviewedFiles: [{ ...f.orphan, retainedStorageId: f.deletedRetained }] }),
    'Retained storage duplicate is missing',
  ],
  [
    'a retained copy whose sha256 differs from the reviewed file',
    (f) => ({ reviewedFiles: [{ ...f.orphan, retainedStorageId: f.differentRetained }] }),
    'Retained storage duplicate metadata changed before deletion',
  ],
  [
    'a unique file created after the cutoff',
    (f) => ({
      reviewedFiles: [],
      reviewedUniqueFiles: [f.recentUnique],
      confirmUniqueOrphanDeletion: UNIQUE_ORPHAN_CONFIRMATION,
    }),
    'Reviewed unique storage file is missing or no longer old enough',
  ],
];

describe('deleteStorageCandidates', () => {
  it.each(DELETION_REFUSALS)('refuses %s and deletes nothing', async (_case, args, error) => {
    const fixture = await storeDeletionFixture();
    const { t, cutoff, liveFiles } = fixture;

    await expect(t.mutation(internal.cleanup.deleteStorageCandidates, { ...args(fixture), cutoff })).rejects.toThrow(
      error,
    );

    const stillStored = await t.run((ctx) =>
      Promise.all(liveFiles.map((storageId) => ctx.storage.get(storageId).then(Boolean))),
    );
    expect(stillStored).toEqual(liveFiles.map(() => true));
  });
});
