// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  CV_SOURCE_RULE,
  PROFILE_IMAGE_RULE,
  UPLOAD_CLAIM_WINDOW_MS,
  checkUploadMetadata,
} from '../../../convex/lib/uploadGuards';
import {
  makeConvexTest,
  TEST_BRIDGE_SECRET as BRIDGE_SECRET,
  seedSignedInUser,
  type ConvexTestHarness,
} from '../_convex-test-setup';

/**
 * A blob as the browser uploads it: convex-test does not record the upload's
 * Content-Type, so the test sets it on the storage metadata like Convex does.
 */
async function upload(t: ConvexTestHarness, contentType: string, bytes = 'bytes'): Promise<Id<'_storage'>> {
  return t.run(async (ctx) => {
    const id = await ctx.storage.store(new NodeBlob([bytes], { type: contentType }) as unknown as Blob);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- system metadata patch, test only
    await (ctx.db as any).patch(id, { contentType });
    return id;
  });
}

async function seedResource(t: ConvexTestHarness): Promise<Id<'_storage'>> {
  const fileId = await upload(t, 'application/pdf', 'resource pdf');
  await t.run((ctx) =>
    ctx.db.insert('resourceFiles', {
      slug: 'guide',
      title: 'Guide',
      description: 'd',
      category: 'c',
      fileId,
      fileName: 'guide.pdf',
      downloads: 0,
      createdAt: Date.now(),
    }),
  );
  return fileId;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('checkUploadMetadata', () => {
  const now = 1_000_000_000;
  const fresh = { _creationTime: now - 1000, size: 1000, contentType: 'image/png' };

  it('accepts a fresh upload of an allowed type and size', () => {
    expect(checkUploadMetadata(fresh, PROFILE_IMAGE_RULE, now)).toBe('ok');
    expect(checkUploadMetadata({ ...fresh, contentType: 'image/jpeg; charset=binary' }, PROFILE_IMAGE_RULE, now)).toBe(
      'ok',
    );
  });

  it('refuses missing, stale, oversized, empty and wrongly typed blobs', () => {
    expect(checkUploadMetadata(null, PROFILE_IMAGE_RULE, now)).toBe('missing');
    expect(
      checkUploadMetadata({ ...fresh, _creationTime: now - UPLOAD_CLAIM_WINDOW_MS - 1 }, PROFILE_IMAGE_RULE, now),
    ).toBe('stale');
    expect(checkUploadMetadata({ ...fresh, size: PROFILE_IMAGE_RULE.maxBytes + 1 }, PROFILE_IMAGE_RULE, now)).toBe(
      'too_large',
    );
    expect(checkUploadMetadata({ ...fresh, size: 0 }, PROFILE_IMAGE_RULE, now)).toBe('too_large');
    expect(checkUploadMetadata({ ...fresh, contentType: 'image/svg+xml' }, PROFILE_IMAGE_RULE, now)).toBe('bad_type');
    expect(checkUploadMetadata({ ...fresh, contentType: 'application/pdf' }, PROFILE_IMAGE_RULE, now)).toBe('bad_type');
    expect(checkUploadMetadata({ ...fresh, contentType: undefined }, PROFILE_IMAGE_RULE, now)).toBe('bad_type');
    expect(checkUploadMetadata({ ...fresh, contentType: 'image/png' }, CV_SOURCE_RULE, now)).toBe('bad_type');
  });
});

describe('users.updateProfileImage', () => {
  it('saves a fresh image upload and deletes the caller previous image', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const first = await upload(t, 'image/png');
    const second = await upload(t, 'image/webp');

    await asUser.mutation(api.users.updateProfileImage, { storageId: first });
    await asUser.mutation(api.users.updateProfileImage, { storageId: second });

    expect((await t.run((ctx) => ctx.db.get(userId)))?.profileImageId).toBe(second);
    expect(await t.run((ctx) => ctx.storage.getUrl(first))).toBeNull();
    expect(await t.run((ctx) => ctx.storage.getUrl(second))).toBeTruthy();
  });

  it('refuses a resource file, so it can be neither downloaded nor deleted through the avatar', async () => {
    const t = makeConvexTest();
    const resourceFileId = await seedResource(t);
    const { userId, asUser } = await seedSignedInUser(t);

    await expect(asUser.mutation(api.users.updateProfileImage, { storageId: resourceFileId })).rejects.toThrow(
      /INVALID_UPLOAD/,
    );
    expect((await t.run((ctx) => ctx.db.get(userId)))?.profileImageId).toBeUndefined();
    expect(await t.run((ctx) => ctx.storage.getUrl(resourceFileId))).toBeTruthy();
  });

  it('refuses a blob uploaded before the claim window (someone else’s or an old file)', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const old = await upload(t, 'image/png');
    const { asUser } = await seedSignedInUser(t);
    vi.advanceTimersByTime(UPLOAD_CLAIM_WINDOW_MS + 1000);

    await expect(asUser.mutation(api.users.updateProfileImage, { storageId: old })).rejects.toThrow(/stale/);
  });

  it('refuses non-image and SVG uploads', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    for (const type of ['application/pdf', 'image/svg+xml', 'text/html']) {
      const id = await upload(t, type);
      await expect(asUser.mutation(api.users.updateProfileImage, { storageId: id })).rejects.toThrow(/bad_type/);
    }
  });

  it('never deletes a resource file a legacy row already points at', async () => {
    const t = makeConvexTest();
    const resourceFileId = await seedResource(t);
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'legacy@example.com', profileImageId: resourceFileId }),
    );
    const replacement = await upload(t, 'image/png');

    await t.withIdentity({ subject: userId as string }).mutation(api.users.updateProfileImage, {
      storageId: replacement,
    });

    expect(await t.run((ctx) => ctx.storage.getUrl(resourceFileId))).toBeTruthy();
    expect((await t.run((ctx) => ctx.db.get(userId)))?.profileImageId).toBe(replacement);
  });

  it('caps profile-image upload URLs per user per day', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    for (let i = 0; i < 20; i++) await asUser.mutation(api.users.generateProfileImageUploadUrl, {});
    await expect(asUser.mutation(api.users.generateProfileImageUploadUrl, {})).rejects.toThrow(/Upload limit/);
  });
});

describe('cvRoasts.generateUploadUrl', () => {
  it('requires a signed-in caller', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.cvRoasts.generateUploadUrl, {})).rejects.toThrow(/Not authenticated/);
  });

  it('caps CV and image upload URLs per user per day', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);
    for (let i = 0; i < 100; i++) await asUser.mutation(api.cvRoasts.generateUploadUrl, {});
    await expect(asUser.mutation(api.cvRoasts.generateUploadUrl, {})).rejects.toThrow(/Upload limit/);
  });
});

describe('cvRoasts.attachSourceFile', () => {
  async function seedRoast(t: ConvexTestHarness, userId: Id<'users'>) {
    return t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'Synthetic',
        brutalityLevel: 'balanced',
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

  it('attaches a fresh CV upload and refuses a resource file', async () => {
    const t = makeConvexTest();
    const resourceFileId = await seedResource(t);
    const { userId, asUser } = await seedSignedInUser(t);
    const roastId = await seedRoast(t, userId);

    await expect(
      asUser.mutation(api.cvRoasts.attachSourceFile, { id: roastId, cvFileId: resourceFileId }),
    ).rejects.toThrow(/INVALID_UPLOAD/);
    const cv = await upload(t, 'application/pdf');
    await asUser.mutation(api.cvRoasts.attachSourceFile, { id: roastId, cvFileId: cv });
    expect((await t.run((ctx) => ctx.db.get(roastId)))?.cvFileId).toBe(cv);
  });
});

describe('errorLogs.submit', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  const base = {
    bridgeSecret: BRIDGE_SECRET,
    feature: 'cvRoast',
    errorType: 'x',
    errorMessage: 'boom',
    browserInfo: { userAgent: 'ua', platform: 'p', language: 'es', viewportWidth: 1, viewportHeight: 1 },
    pageUrl: '/',
    phase: 'p',
  };

  it('accepts no file id at all, so a report can attach neither a CV nor a resource blob', async () => {
    const t = makeConvexTest();
    const resourceFileId = await seedResource(t);

    await expect(t.mutation(api.errorLogs.submit, { ...base, cvFileId: resourceFileId } as never)).rejects.toThrow(
      /cvFileId/,
    );
    expect(await t.run((ctx) => ctx.db.query('errorLogs').collect())).toEqual([]);
  });
});
