// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import {
  asUser,
  makeConvexTest,
  TEST_BRIDGE_SECRET as BRIDGE_SECRET,
  type ConvexTestHarness,
} from '../_convex-test-setup';

async function seed(t: ConvexTestHarness, downloads = 0) {
  return t.run(async (ctx) => {
    const fileId = await ctx.storage.store(new NodeBlob(['pdf']) as unknown as Blob);
    const resourceId = await ctx.db.insert('resourceFiles', {
      slug: 'guide',
      title: 'Guide',
      description: 'd',
      category: 'c',
      fileId,
      fileName: 'guide.pdf',
      downloads,
      createdAt: Date.now(),
    });
    const adminId = await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true });
    return { resourceId, adminId };
  });
}

const download = (t: ConvexTestHarness) =>
  t.mutation(api.resourceFiles.recordDownload, {
    bridgeSecret: BRIDGE_SECRET,
    slug: 'guide',
    email: 'reader@example.com',
  });

describe('resource download counts', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('a download leaves the row the public list reads untouched; admins see the exact count at once', async () => {
    const t = makeConvexTest();
    const { resourceId, adminId } = await seed(t);
    const before = await t.run((ctx) => ctx.db.get(resourceId));

    await download(t);
    await download(t);

    expect(await t.run((ctx) => ctx.db.get(resourceId))).toEqual(before);
    const admin = await asUser(t, adminId).query(api.resourceFiles.listAdmin, {});
    expect(admin).toEqual([expect.objectContaining({ slug: 'guide', downloads: 2 })]);
    const stats = await asUser(t, adminId).query(api.admin.getDetailedStats, {});
    expect(stats.counts.totalDownloads).toBe(2);
  });

  it('the hourly sync copies the exact count to the public list, and writes nothing when it has not moved', async () => {
    const t = makeConvexTest();
    const { resourceId } = await seed(t);
    await download(t);

    expect(await t.mutation(internal.resourceFiles.syncPublicDownloads, {})).toEqual({ updated: 1 });
    expect(await t.query(api.resourceFiles.list, {})).toEqual([expect.objectContaining({ downloads: 1 })]);
    const synced = await t.run((ctx) => ctx.db.get(resourceId));
    expect(await t.mutation(internal.resourceFiles.syncPublicDownloads, {})).toEqual({ updated: 0 });
    expect(await t.run((ctx) => ctx.db.get(resourceId))).toEqual(synced);
  });

  it('counts on from the public number for a resource with no counter yet, and an admin set wins', async () => {
    const t = makeConvexTest();
    const { adminId } = await seed(t, 41);
    await download(t);
    const asAdmin = asUser(t, adminId);
    expect(await asAdmin.query(api.resourceFiles.listAdmin, {})).toEqual([expect.objectContaining({ downloads: 42 })]);

    await asAdmin.mutation(api.resourceFiles.updateDownloads, { slug: 'guide', downloads: 7 });
    expect(await asAdmin.query(api.resourceFiles.listAdmin, {})).toEqual([expect.objectContaining({ downloads: 7 })]);
    expect(await t.query(api.resourceFiles.list, {})).toEqual([expect.objectContaining({ downloads: 7 })]);
  });

  it('deleting a resource drops its counter', async () => {
    const t = makeConvexTest();
    const { adminId } = await seed(t);
    await download(t);
    await asUser(t, adminId).mutation(api.resourceFiles.deleteResource, { slug: 'guide' });
    expect(await t.run((ctx) => ctx.db.query('resourceDownloadCounts').collect())).toEqual([]);
  });
});
