// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * A marking run cut short after some pages were written must still be
 * undoable by its `markedAt`: the error carries it. The failure is forced in
 * `isProBuyer`, which the rule calls once per candidate in each pass.
 */
const control = vi.hoisted(() => ({ calls: 0, failAfter: Infinity, failSubscriberLookup: false }));
vi.mock('../../../convex/lib/campaignAudience', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../convex/lib/campaignAudience')>();
  return {
    ...actual,
    isProBuyer: async (...args: Parameters<typeof actual.isProBuyer>) => {
      control.calls += 1;
      if (control.calls > control.failAfter) throw new Error('read failed');
      return actual.isProBuyer(...args);
    },
    subscriberForDelivery: async (...args: Parameters<typeof actual.subscriberForDelivery>) => {
      if (control.failSubscriberLookup) throw new Error('lookup failed');
      return actual.subscriberForDelivery(...args);
    },
    // A tiny legacy scan, so a test can hit its limit.
    LEGACY_SCAN_LIMIT: 3,
  };
});

const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const CANDIDATES = 150;

describe('campaign-inactive run cut short', () => {
  it('rethrows with the run markedAt, and undo by it clears the pages already marked', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    const admin = t.withIdentity({ subject: adminId as string });
    const now = Date.now();
    await t.run(async (ctx) => {
      const edition: Id<'newsletterEditions'> = await ctx.db.insert('newsletterEditions', {
        editionNumber: 0,
        title: 'E01',
        previewText: '',
        kind: 'plain',
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw',
        status: 'sent',
        sentAt: now,
        createdAt: now,
        updatedAt: now,
      });
      const emails = ['reader@example.com', ...Array.from({ length: CANDIDATES }, (_, i) => `silent${i}@example.com`)];
      for (const email of emails) {
        await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented });
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email,
          token: `t-${email}`,
          createdAt: now,
          used: false,
          editionId: edition,
          deliveredAt: now,
          ...(email === 'reader@example.com' ? { openedAt: now } : {}),
        });
      }
    });
    const editionIds = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterEditions').collect()).map((e) => e._id),
    );
    // A real run reads subscribers once (the guards use the per-edition stats): it fails on its second page.
    control.calls = 0;
    control.failAfter = 100;
    const error: Error & { data?: { code?: string; markedAt?: number } } = await admin
      .action(api.newsletterCampaign.markCampaignInactive, { editionIds, dryRun: false })
      .then(() => {
        throw new Error('expected the run to fail');
      })
      .catch((err: Error & { data?: { code?: string; markedAt?: number } }) => err);
    // A coded ConvexError: production redacts plain Error messages, never ConvexError data.
    expect(error.data?.code).toBe('INACTIVE_PARTIAL');
    const markedAt = error.data?.markedAt ?? 0;
    expect(markedAt).toBeGreaterThan(0);
    const marked = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterSubscribers').collect()).filter((row) => row.campaignInactiveAt === markedAt),
    );
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.length).toBeLessThan(CANDIDATES);

    control.failAfter = Infinity;
    const undo = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { markedAt, dryRun: false });
    expect(undo).toMatchObject({ matched: marked.length, cleared: marked.length });
  });
});

describe('the inactive-mark clear never fails a webhook event', () => {
  it('keeps the open and the dedupe row when the clear step throws', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const editionId = await ctx.db.insert('newsletterEditions', {
        editionNumber: 0,
        title: 'V1',
        previewText: '',
        kind: 'plain',
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw',
        status: 'sent',
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert('newsletterSubscribers', {
        email: 'late@example.com',
        subscribedAt: 1,
        ...consented,
        campaignInactiveAt: 1,
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'late@example.com',
        token: 't-late',
        createdAt: 1,
        used: false,
        editionId,
        deliveredAt: 1,
        resendMessageId: 'm-late',
      });
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    control.failSubscriberLookup = true;
    try {
      await expect(
        t.mutation(internal.resendWebhook.recordEvent, { svixId: 'evt-1', type: 'email.opened', messageId: 'm-late' }),
      ).resolves.toEqual({ status: 'applied' });
    } finally {
      control.failSubscriberLookup = false;
    }
    const state = await t.run(async (ctx) => ({
      token: await ctx.db.query('newsletterUnsubscribeTokens').first(),
      events: await ctx.db.query('newsletterWebhookEvents').collect(),
    }));
    expect(state.token?.openedAt).toEqual(expect.any(Number));
    expect(state.events.map((event) => event.svixId)).toEqual(['evt-1']);
    // Logged without the address.
    expect(warn.mock.calls.flat().join(' ')).not.toContain('late@');
    warn.mockRestore();
  });
});

describe('undo by emails with a bounded legacy scan', () => {
  it('says incomplete when the scan for unindexed rows hits its limit, and skips it when every address is indexed', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    const admin = t.withIdentity({ subject: adminId as string });
    await t.run(async (ctx) => {
      for (const email of ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com', 'Legacy@Example.com']) {
        await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented, campaignInactiveAt: 4 });
      }
    });
    expect(
      await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { emails: ['a@example.com'] }),
    ).toMatchObject({ matched: 1, notFound: 0, incomplete: false });
    expect(
      await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { emails: ['legacy@example.com'] }),
    ).toMatchObject({ incomplete: true });
  });

  it('says incomplete, not more, when one address has more indexed rows than the scan reads', async () => {
    // Another call would read the same unmarked rows again, so «call again» would never progress.
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    const admin = t.withIdentity({ subject: adminId as string });
    await t.run(async (ctx) => {
      for (let i = 0; i < 4; i += 1) {
        await ctx.db.insert('newsletterSubscribers', { email: 'dup@example.com', subscribedAt: 1, ...consented });
      }
      await ctx.db.insert('newsletterSubscribers', {
        email: 'dup@example.com',
        subscribedAt: 1,
        ...consented,
        campaignInactiveAt: 4,
      });
    });
    expect(
      await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { emails: ['dup@example.com'] }),
    ).toMatchObject({ more: false, incomplete: true });
  });
});
