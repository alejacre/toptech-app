// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  makeConvexTest,
  TEST_BRIDGE_SECRET as BRIDGE,
  type ConvexTestHarness,
  newsletterRecipients,
} from '../_convex-test-setup';
import { MARKETING_CONSENT_VERSION } from '../../../convex/lib/marketingConsent';

const viaBridge = { bridgeSecret: BRIDGE };

async function subscriberOf(t: ConvexTestHarness, email: string) {
  return t.run((ctx) =>
    ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first(),
  );
}

async function seedUser(
  t: ConvexTestHarness,
  email: string,
  account: { provider: 'password' | 'google' | 'linkedin'; emailVerified?: boolean },
  extra: { isAdmin?: boolean } = {},
): Promise<Id<'users'>> {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email, ...extra });
    await ctx.db.insert('authAccounts', {
      userId,
      provider: account.provider,
      providerAccountId: email,
      ...(account.emailVerified ? { emailVerified: email } : {}),
    });
    return userId;
  });
}

describe('newsletter consent record', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('records where a bridge subscription came from and which consent text it saw', async () => {
    const t = makeConvexTest();
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'res@example.com', source: 'resource' });
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'foot@example.com', source: 'footer' });

    expect(await subscriberOf(t, 'res@example.com')).toMatchObject({
      status: 'pending',
      source: 'resource',
      consentVersion: MARKETING_CONSENT_VERSION,
    });
    expect(await subscriberOf(t, 'foot@example.com')).toMatchObject({ source: 'footer' });
  });

  it('keeps the source through the confirmation link', async () => {
    const t = makeConvexTest();
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'res@example.com', source: 'resource' });
    const token = await t.run(async (ctx) => (await ctx.db.query('newsletterConfirmTokens').first())!.token);
    await t.mutation(api.newsletter.confirmSubscription, { token });

    expect(await subscriberOf(t, 'res@example.com')).toMatchObject({
      status: 'active',
      source: 'resource',
      consentVersion: MARKETING_CONSENT_VERSION,
    });
  });

  it('marks admin additions as admin, not as visitor consent', async () => {
    const t = makeConvexTest();
    const adminId = await seedUser(
      t,
      'admin@example.com',
      { provider: 'password', emailVerified: true },
      { isAdmin: true },
    );
    const asAdmin = t.withIdentity({ subject: adminId });
    await asAdmin.mutation(api.newsletter.subscribe, { email: 'one@example.com' });
    await asAdmin.mutation(api.newsletter.bulkSubscribe, { emails: ['two@example.com'], action: 'subscribe' });

    expect(await subscriberOf(t, 'one@example.com')).toMatchObject({ status: 'active', source: 'admin' });
    expect(await subscriberOf(t, 'two@example.com')).toMatchObject({
      status: 'active',
      source: 'admin',
      confirmedAt: expect.any(Number),
    });
  });

  it('bulk unsubscribe also stops a pending request: its mailed link no longer activates the address', async () => {
    const t = makeConvexTest();
    const adminId = await seedUser(
      t,
      'admin@example.com',
      { provider: 'password', emailVerified: true },
      { isAdmin: true },
    );
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'pend@example.com' });
    const token = await t.run(async (ctx) => (await ctx.db.query('newsletterConfirmTokens').first())!.token);

    const result = await t.withIdentity({ subject: adminId }).mutation(api.newsletter.bulkSubscribe, {
      emails: ['pend@example.com', 'nobody@example.com'],
      action: 'unsubscribe',
    });

    expect(result).toEqual({ success: 1, skipped: 1 });
    expect(await subscriberOf(t, 'pend@example.com')).toMatchObject({ status: 'unsubscribed' });
    await expect(t.mutation(api.newsletter.confirmSubscription, { token })).resolves.toMatchObject({ success: false });
    expect(await subscriberOf(t, 'pend@example.com')).toMatchObject({ status: 'unsubscribed' });
  });

  describe('subscribeSelf (signup checkbox)', () => {
    it('activates a verified password account at once, recording signup consent', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'Me@Example.com', { provider: 'password', emailVerified: true });

      const result = await t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, { locale: 'en' });
      expect(result).toEqual({ success: true, alreadySubscribed: false });
      expect(await subscriberOf(t, 'me@example.com')).toMatchObject({
        status: 'active',
        source: 'signup',
        consentVersion: MARKETING_CONSENT_VERSION,
        confirmedAt: expect.any(Number),
        locale: 'en',
      });
      expect(await newsletterRecipients(t)).toHaveLength(1);
    });

    it('activates a Google account (Google verifies the address)', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'g@example.com', { provider: 'google' });
      await t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, {});
      expect(await subscriberOf(t, 'g@example.com')).toMatchObject({ status: 'active', source: 'signup' });
    });

    it('activates a LinkedIn account whose address LinkedIn verified', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'li@example.com', { provider: 'linkedin', emailVerified: true });
      await t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, {});
      expect(await subscriberOf(t, 'li@example.com')).toMatchObject({ status: 'active', source: 'signup' });
    });

    it('refuses an unverified password account', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'unverified@example.com', { provider: 'password' });
      await expect(t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, {})).rejects.toThrow(
        /EMAIL_NOT_VERIFIED/,
      );
      expect(await subscriberOf(t, 'unverified@example.com')).toBeNull();
    });

    it('refuses anonymous callers', async () => {
      const t = makeConvexTest();
      await expect(t.mutation(api.newsletter.subscribeSelf, {})).rejects.toThrow(/Not authenticated/);
    });

    it('leaves an existing active subscription and its original source untouched', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'old@example.com', { provider: 'google' });
      await t.run((ctx) =>
        ctx.db.insert('newsletterSubscribers', {
          email: 'old@example.com',
          subscribedAt: 1,
          status: 'active',
          source: 'footer',
          consentVersion: 'v0',
        }),
      );
      const result = await t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, {});
      expect(result).toEqual({ success: true, alreadySubscribed: true });
      expect(await subscriberOf(t, 'old@example.com')).toMatchObject({ source: 'footer', consentVersion: 'v0' });
    });

    it('records signup consent on an active row that had none (added by an admin)', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'added@example.com', { provider: 'google' });
      await t.run((ctx) =>
        ctx.db.insert('newsletterSubscribers', {
          email: 'added@example.com',
          subscribedAt: 1,
          status: 'active',
          source: 'admin',
        }),
      );
      const result = await t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, {});
      expect(result).toEqual({ success: true, alreadySubscribed: false });
      expect(await subscriberOf(t, 'added@example.com')).toMatchObject({
        status: 'active',
        source: 'signup',
        consentVersion: MARKETING_CONSENT_VERSION,
      });
      expect(await newsletterRecipients(t)).toHaveLength(1);
    });

    it('re-subscribes a user who had unsubscribed: ticking the box is a fresh consent', async () => {
      const t = makeConvexTest();
      const userId = await seedUser(t, 'back@example.com', { provider: 'google' });
      await t.run((ctx) =>
        ctx.db.insert('newsletterSubscribers', { email: 'back@example.com', subscribedAt: 1, status: 'unsubscribed' }),
      );
      await t.withIdentity({ subject: userId }).mutation(api.newsletter.subscribeSelf, {});
      expect(await subscriberOf(t, 'back@example.com')).toMatchObject({
        status: 'active',
        source: 'signup',
        consentVersion: MARKETING_CONSENT_VERSION,
      });
    });
  });
});
