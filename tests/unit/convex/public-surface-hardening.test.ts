// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET } from '../_convex-test-setup';

/**
 * Public Convex functions are internet-reachable. These tests pin the
 * server-side gates that keep browsers from writing ops tables directly or
 * harvesting storage URLs without the email gate.
 */
describe('public surface hardening', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  const browserInfo = { userAgent: 'ua', platform: 'p', language: 'es', viewportWidth: 1, viewportHeight: 1 };

  it('errorLogs.submit requires the server-bridge secret', async () => {
    const t = makeConvexTest();
    const base = { feature: 'cvRoast', errorType: 'x', errorMessage: 'boom', browserInfo, pageUrl: '/', phase: 'p' };
    await expect(t.mutation(api.errorLogs.submit, base)).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.errorLogs.submit, { ...base, bridgeSecret: 'wrong' })).rejects.toThrow(/Unauthorized/);
    const result = await t.mutation(api.errorLogs.submit, { ...base, bridgeSecret: BRIDGE_SECRET });
    expect(result.success).toBe(true);
  });

  it('errorLogs.submit stores only identifier feature and phase names, whoever holds the bridge secret', async () => {
    const t = makeConvexTest();
    const base = {
      bridgeSecret: BRIDGE_SECRET,
      errorType: 'x',
      errorMessage: 'boom',
      browserInfo,
      pageUrl: '/',
    };
    for (const name of ['$where', 'café', '__proto__', '?"cvRoast"', 'a'.repeat(65)]) {
      await expect(t.mutation(api.errorLogs.submit, { ...base, feature: name, phase: 'render' })).rejects.toThrow(
        /feature or phase/,
      );
      await expect(t.mutation(api.errorLogs.submit, { ...base, feature: 'cvRoast', phase: name })).rejects.toThrow(
        /feature or phase/,
      );
    }
    expect(await t.run((ctx) => ctx.db.query('errorLogs').collect())).toEqual([]);

    // The server-side writers that skip /api/error-log (funnel retries, CSP reports).
    await t.mutation(api.errorLogs.submit, { ...base, feature: 'funnel', phase: 'checkout_started' });
    await t.mutation(api.errorLogs.submit, { ...base, feature: 'csp', phase: 'report' });
    expect(await t.run((ctx) => ctx.db.query('errorLogs').collect())).toHaveLength(2);
  });

  it('resourceFiles public queries never return a storage URL', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const fileId = await ctx.storage.store(new NodeBlob(['pdf']) as unknown as Blob);
      await ctx.db.insert('resourceFiles', {
        slug: 'guide',
        title: 'Guide',
        description: 'd',
        category: 'c',
        fileId,
        fileName: 'guide.pdf',
        downloads: 0,
        createdAt: Date.now(),
      });
    });
    const list = await t.query(api.resourceFiles.list, {});
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('fileUrl');
    expect(list[0]).not.toHaveProperty('fileId');
    const one = await t.query(api.resourceFiles.getBySlug, { slug: 'guide' });
    expect(one).not.toHaveProperty('fileUrl');
    expect(one).not.toHaveProperty('fileId');

    const url = await t.mutation(api.resourceFiles.recordDownload, {
      bridgeSecret: BRIDGE_SECRET,
      slug: 'guide',
      email: 'reader@example.com',
    });
    expect(typeof url).toBe('string');
  });

  // Hidden resources are reachable by link but not downloadable; an unknown slug is not a download.
  it('resourceFiles.recordDownload records nothing and returns no URL for a missing or hidden resource', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const fileId = await ctx.storage.store(new NodeBlob(['pdf']) as unknown as Blob);
      await ctx.db.insert('resourceFiles', {
        slug: 'hidden-guide',
        title: 'Hidden guide',
        description: 'd',
        category: 'c',
        fileId,
        fileName: 'hidden-guide.pdf',
        downloads: 0,
        hidden: true,
        createdAt: Date.now(),
      });
    });

    for (const slug of ['hidden-guide', 'no-such-guide']) {
      const url = await t.mutation(api.resourceFiles.recordDownload, {
        bridgeSecret: BRIDGE_SECRET,
        slug,
        email: 'reader@example.com',
      });
      expect(url).toBeNull();
    }

    expect(await t.run((ctx) => ctx.db.query('resourceDownloads').collect())).toEqual([]);
    const hidden = await t.run((ctx) => ctx.db.query('resourceFiles').first());
    expect(hidden?.downloads).toBe(0);
  });

  it('enterpriseLeads.submit is bridge-gated, validates email and bounds fields', async () => {
    const t = makeConvexTest();
    const lead = { companyName: 'Acme', contactName: 'Jane', email: 'jane@example.com', teamSize: '10-50' };
    await expect(t.mutation(api.enterpriseLeads.submit, lead)).rejects.toThrow(/Unauthorized/);
    await expect(
      t.mutation(api.enterpriseLeads.submit, { ...lead, bridgeSecret: BRIDGE_SECRET, email: 'not-an-email' }),
    ).rejects.toThrow(/EMAIL_REJECTED/);
    await expect(
      t.mutation(api.enterpriseLeads.submit, { ...lead, bridgeSecret: BRIDGE_SECRET, message: 'x'.repeat(5001) }),
    ).rejects.toThrow(/FIELD_TOO_LONG/);
    const id = await t.mutation(api.enterpriseLeads.submit, { ...lead, bridgeSecret: BRIDGE_SECRET, message: ' hi ' });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({ companyName: 'Acme', email: 'jane@example.com', message: 'hi', status: 'new' });
  });

  it('newsletter.unsubscribe by raw email is admin-only', async () => {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', {
        email: 'sub@example.com',
        status: 'active',
        subscribedAt: Date.now(),
      });
      return {
        adminId: await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }),
        userId: await ctx.db.insert('users', { email: 'user@example.com' }),
      };
    });
    await expect(t.mutation(api.newsletter.unsubscribe, { email: 'sub@example.com' })).rejects.toThrow();
    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.newsletter.unsubscribe, { email: 'sub@example.com' }),
    ).rejects.toThrow();
    await t
      .withIdentity({ subject: adminId as string })
      .mutation(api.newsletter.unsubscribe, { email: 'sub@example.com' });
    const sub = await t.run((ctx) =>
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'sub@example.com'))
        .first(),
    );
    expect(sub?.status).toBe('unsubscribed');
  });

  it('users.updateProfileImage rejects unknown storage ids and keeps the current image', async () => {
    const t = makeConvexTest();
    const { userId, currentId } = await t.run(async (ctx) => {
      const currentId = await ctx.storage.store(new NodeBlob(['img']) as unknown as Blob);
      const userId = await ctx.db.insert('users', { email: 'pic@example.com', profileImageId: currentId });
      return { userId, currentId };
    });
    const asUser = t.withIdentity({ subject: userId as string });
    const missingId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new NodeBlob(['tmp']) as unknown as Blob);
      await ctx.storage.delete(id);
      return id;
    });
    await expect(asUser.mutation(api.users.updateProfileImage, { storageId: missingId })).rejects.toThrow(
      /INVALID_UPLOAD/,
    );
    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user?.profileImageId).toBe(currentId);
    expect(await t.run((ctx) => ctx.storage.getUrl(currentId))).toBeTruthy();
  });
});

describe('anonymous-write mutations are bridge-gated', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('newsletter.subscribe accepts the bridge secret or an admin, never an anonymous browser', async () => {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => ({
      adminId: await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }),
      userId: await ctx.db.insert('users', { email: 'user@example.com' }),
    }));
    await expect(t.mutation(api.newsletter.subscribe, { email: 'a@example.com' })).rejects.toThrow(/Not authenticated/);
    await expect(
      t.withIdentity({ subject: userId as string }).mutation(api.newsletter.subscribe, { email: 'a@example.com' }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.newsletter.subscribe, { bridgeSecret: 'wrong', email: 'a@example.com' }),
    ).rejects.toThrow(/Unauthorized/);
    const viaBridge = await t.mutation(api.newsletter.subscribe, {
      bridgeSecret: BRIDGE_SECRET,
      email: 'a@example.com',
    });
    expect(viaBridge).toEqual({ success: true, alreadySubscribed: false, pendingConfirmation: true });
    const viaAdmin = await t
      .withIdentity({ subject: adminId as string })
      .mutation(api.newsletter.subscribe, { email: 'b@example.com' });
    expect(viaAdmin.success).toBe(true);
  });

  it('feedback.submit requires the bridge secret and bounds message/pageUrl', async () => {
    const t = makeConvexTest();
    const base = { message: 'This is useful feedback', pageUrl: 'https://www.toptech.es/cv-roast' };
    await expect(t.mutation(api.feedback.submit, base)).rejects.toThrow(/Unauthorized/);
    await expect(
      t.mutation(api.feedback.submit, { ...base, bridgeSecret: BRIDGE_SECRET, message: 'x'.repeat(2001) }),
    ).rejects.toThrow(/FIELD_TOO_LONG/);
    await expect(
      t.mutation(api.feedback.submit, { ...base, bridgeSecret: BRIDGE_SECRET, pageUrl: 'h'.repeat(2001) }),
    ).rejects.toThrow(/FIELD_TOO_LONG/);
    await expect(
      t.mutation(api.feedback.submit, { ...base, bridgeSecret: BRIDGE_SECRET, message: 'short' }),
    ).rejects.toThrow(/MESSAGE_TOO_SHORT/);
    const result = await t.mutation(api.feedback.submit, { ...base, bridgeSecret: BRIDGE_SECRET });
    expect(result.success).toBe(true);
  });
});
