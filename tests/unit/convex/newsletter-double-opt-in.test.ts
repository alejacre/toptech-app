// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import {
  makeConvexTest,
  TEST_BRIDGE_SECRET as BRIDGE,
  type ConvexTestHarness,
  newsletterRecipients,
  mintUnsubscribeToken,
} from '../_convex-test-setup';
import {
  buildNewsletterConfirmationEmail,
  newsletterConfirmPath,
  toNewsletterLocale,
} from '../../../convex/lib/newsletterConfirmationEmail';

const viaBridge = { bridgeSecret: BRIDGE };

async function subscriberOf(t: ConvexTestHarness, email: string) {
  return t.run((ctx) =>
    ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first(),
  );
}
async function tokenFor(t: ConvexTestHarness, email: string) {
  const rows = await t.run((ctx) =>
    ctx.db
      .query('newsletterConfirmTokens')
      .withIndex('by_email', (q) => q.eq('email', email))
      .collect(),
  );
  return rows.at(-1)!;
}

describe('newsletter double opt-in', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('a public subscribe creates a pending row, a token and schedules the confirmation email', async () => {
    const t = makeConvexTest();
    const result = await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'New@Example.com', locale: 'fr' });
    expect(result).toEqual({ success: true, alreadySubscribed: false, pendingConfirmation: true });

    const sub = await subscriberOf(t, 'new@example.com');
    expect(sub).toMatchObject({ status: 'pending', locale: 'fr' });
    expect(sub?.confirmedAt).toBeUndefined();

    const token = await tokenFor(t, 'new@example.com');
    expect(token).toMatchObject({ used: false, locale: 'fr' });
    expect(token.expiresAt - token.createdAt).toBe(48 * 60 * 60 * 1000);

    // Editions only go to `active`: a pending address must never be a recipient.
    const recipients = await newsletterRecipients(t);
    expect(recipients).toEqual([]);

    // The email is sent by a scheduled action (no RESEND key in tests: it logs and returns failed).
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].name).toBe('newsletterConfirmation:sendConfirmation');
    expect(scheduled[0].args[0]).toMatchObject({ email: 'new@example.com', locale: 'fr' });
  });

  it('confirming the token activates the subscriber exactly once', async () => {
    const t = makeConvexTest();
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'a@example.com' });
    const { token } = await tokenFor(t, 'a@example.com');

    const first = await t.mutation(api.newsletter.confirmSubscription, { token });
    expect(first).toEqual({ success: true, email: 'a@example.com' });
    expect(await subscriberOf(t, 'a@example.com')).toMatchObject({ status: 'active', confirmedAt: expect.any(Number) });

    const second = await t.mutation(api.newsletter.confirmSubscription, { token });
    expect(second).toEqual({ success: false, errorCode: 'alreadyUsed' });
    expect(await t.mutation(api.newsletter.confirmSubscription, { token: 'nope' })).toEqual({
      success: false,
      errorCode: 'invalidToken',
    });
  });

  it('an expired token is rejected and the address stays pending', async () => {
    const t = makeConvexTest();
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'late@example.com' });
    const { token } = await tokenFor(t, 'late@example.com');
    vi.advanceTimersByTime(49 * 60 * 60 * 1000);
    expect(await t.mutation(api.newsletter.confirmSubscription, { token })).toEqual({
      success: false,
      errorCode: 'expired',
    });
    expect((await subscriberOf(t, 'late@example.com'))?.status).toBe('pending');
  });

  it('an unconfirmed request is deleted a few days after its last token expired', async () => {
    const t = makeConvexTest();
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'late@example.com' });
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'later@example.com' });
    // Confirmed once, unsubscribed, then requested again under the old flow (which set `pending`).
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'was-in@example.com',
        subscribedAt: 1,
        confirmedAt: 2,
        status: 'pending',
      }),
    );
    const sweep = async () => {
      const result = await t.mutation(internal.newsletter.cleanupExpiredConfirmTokens, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      return result;
    };

    // Enabled by an admin after checking the dry-run report (next test).
    await t.run((ctx) =>
      ctx.db.insert('settings', { key: 'newsletter.pendingPurgeEnabled', value: true, updatedAt: 1 }),
    );

    vi.advanceTimersByTime(49 * 60 * 60 * 1000);
    expect(await sweep()).toEqual({ deleted: 0 });
    expect((await subscriberOf(t, 'late@example.com'))?.status).toBe('pending');

    // The second address asks again; its new token keeps the request alive.
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'later@example.com' });
    vi.advanceTimersByTime(3 * 24 * 60 * 60 * 1000);
    expect(await sweep()).toEqual({ deleted: 2 });
    expect(await subscriberOf(t, 'late@example.com')).toBeNull();
    expect((await subscriberOf(t, 'later@example.com'))?.status).toBe('pending');
    expect((await subscriberOf(t, 'was-in@example.com'))?.status).toBe('unsubscribed');
  });

  it('deletes only pure form requests, reverts any row with an earlier subscription, and reports first', async () => {
    const t = makeConvexTest();
    const pending = { subscribedAt: 1, status: 'pending' as const };
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', { ...pending, email: 'form@example.com', source: 'footer' });
      await ctx.db.insert('newsletterSubscribers', { ...pending, email: 'diag@example.com', source: 'diagnostic' });
      await ctx.db.insert('newsletterSubscribers', { ...pending, email: 'admin@example.com', source: 'admin' });
      await ctx.db.insert('newsletterSubscribers', { ...pending, email: 'legacy@example.com' });
      await ctx.db.insert('newsletterSubscribers', {
        ...pending,
        email: 'reviewed@example.com',
        source: 'footer',
        legacyConsent: 'doubtful',
      });
      await ctx.db.insert('newsletterSubscribers', {
        ...pending,
        email: 'left@example.com',
        source: 'resource',
        unsubscribedAt: 1,
      });
    });
    vi.advanceTimersByTime(6 * 24 * 60 * 60 * 1000);
    const statuses = () =>
      t.run(async (ctx) =>
        Object.fromEntries((await ctx.db.query('newsletterSubscribers').collect()).map((r) => [r.email, r.status])),
      );
    const before = await statuses();

    // Not enabled yet: a report only.
    expect(await t.mutation(internal.newsletter.purgeUnconfirmedSubscribers, {})).toEqual({
      deleted: 2,
      reverted: 4,
      dryRun: true,
    });
    expect(await statuses()).toEqual(before);

    await t.run((ctx) =>
      ctx.db.insert('settings', { key: 'newsletter.pendingPurgeEnabled', value: true, updatedAt: 1 }),
    );
    expect(await t.mutation(internal.newsletter.purgeUnconfirmedSubscribers, {})).toMatchObject({ dryRun: false });
    expect(await statuses()).toEqual({
      'admin@example.com': 'unsubscribed',
      'legacy@example.com': 'unsubscribed',
      'reviewed@example.com': 'unsubscribed',
      'left@example.com': 'unsubscribed',
    });
  });

  it('a confirmation token older than the unsubscribe never reactivates the address', async () => {
    const t = makeConvexTest();
    // Unsubscribed before `unsubscribedAt` was recorded, with a token minted earlier (pre-deploy).
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', {
        email: 'old@example.com',
        subscribedAt: 1,
        status: 'unsubscribed',
      });
      await ctx.db.insert('newsletterConfirmTokens', {
        email: 'old@example.com',
        token: 'pre-deploy',
        locale: 'es',
        createdAt: Date.now() - 60 * 60 * 1000,
        expiresAt: Date.now() + 47 * 60 * 60 * 1000,
        used: false,
      });
    });
    expect(await t.mutation(api.newsletter.confirmSubscription, { token: 'pre-deploy' })).toEqual({
      success: false,
      errorCode: 'invalidToken',
    });

    // A fresh request after the unsubscribe is honoured.
    vi.advanceTimersByTime(25 * 60 * 60 * 1000);
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'old@example.com' });
    const { token } = await tokenFor(t, 'old@example.com');
    expect(token).not.toBe('pre-deploy');
    expect((await t.mutation(api.newsletter.confirmSubscription, { token })).success).toBe(true);
    expect((await subscriberOf(t, 'old@example.com'))?.status).toBe('active');
  });

  it('the token sweep chains batches until every expired token is gone', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert('newsletterConfirmTokens', {
          email: `x${i}@example.com`,
          token: `t${i}`,
          locale: 'es',
          createdAt: 1,
          expiresAt: 2,
          used: false,
        });
      }
    });
    expect(await t.mutation(internal.newsletter.cleanupExpiredConfirmTokens, {})).toEqual({ deleted: 500 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').collect())).toEqual([]);
  });

  it('a public request leaves an unsubscribed address unsubscribed until the link is clicked', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', { email: 'gone@example.com', status: 'unsubscribed', subscribedAt: 1 }),
    );
    const result = await t.mutation(api.newsletter.subscribe, {
      ...viaBridge,
      email: 'gone@example.com',
      source: 'resource',
      locale: 'it',
    });
    expect(result.pendingConfirmation).toBe(true);
    expect((await subscriberOf(t, 'gone@example.com'))?.status).toBe('unsubscribed');

    const { token } = await tokenFor(t, 'gone@example.com');
    await t.mutation(api.newsletter.confirmSubscription, { token });
    expect(await subscriberOf(t, 'gone@example.com')).toMatchObject({
      status: 'active',
      source: 'resource',
      consentVersion: expect.any(String),
      locale: 'it',
    });
  });

  it('an unsubscribe after the request wins over a late confirmation', async () => {
    const t = makeConvexTest();
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'flip@example.com' });
    const { token } = await tokenFor(t, 'flip@example.com');
    const unsubscribeToken = await mintUnsubscribeToken(t, 'flip@example.com');
    await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: unsubscribeToken });

    expect((await t.mutation(api.newsletter.confirmSubscription, { token })).success).toBe(false);
    expect((await subscriberOf(t, 'flip@example.com'))?.status).toBe('unsubscribed');
  });

  it('an address with valid consent gets the same answer as a new one and no new email', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'in@example.com',
        status: 'active',
        subscribedAt: 1,
        source: 'footer',
        consentVersion: '2026-10-20',
      }),
    );
    const result = await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'in@example.com' });
    expect(result).toEqual({ success: true, alreadySubscribed: false, pendingConfirmation: true });
    expect(await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').collect())).toEqual([]);
  });

  it('an active row without valid consent (admin, bulk, legacy) can confirm its own opt-in', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'added@example.com',
        status: 'active',
        source: 'admin',
        subscribedAt: 1,
      }),
    );
    expect(await newsletterRecipients(t)).toEqual([]);

    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'added@example.com' });
    // Still active meanwhile, but still not a recipient.
    expect((await subscriberOf(t, 'added@example.com'))?.status).toBe('active');
    const { token } = await tokenFor(t, 'added@example.com');
    expect(await t.mutation(api.newsletter.confirmSubscription, { token })).toEqual({
      success: true,
      email: 'added@example.com',
    });

    expect(await subscriberOf(t, 'added@example.com')).toMatchObject({ status: 'active', source: 'footer' });
    expect(await newsletterRecipients(t)).toEqual([{ email: 'added@example.com' }]);
  });

  it('sends at most one confirmation per address per 24 h', async () => {
    const t = makeConvexTest();
    const uniform = { success: true, alreadySubscribed: false, pendingConfirmation: true };
    for (const email of ['victim@example.com', 'Victim@Example.com', 'victim@example.com']) {
      expect(await t.mutation(api.newsletter.subscribe, { ...viaBridge, email })).toEqual(uniform);
    }
    const tokens = () =>
      t.run((ctx) =>
        ctx.db
          .query('newsletterConfirmTokens')
          .withIndex('by_email', (q) => q.eq('email', 'victim@example.com'))
          .collect(),
      );
    expect(await tokens()).toHaveLength(1);

    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'victim@example.com' });
    expect(await tokens()).toHaveLength(2);
  });

  it('an admin subscribing by hand activates immediately (explicit operator action)', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    const result = await t
      .withIdentity({ subject: adminId as string })
      .mutation(api.newsletter.subscribe, { email: 'manual@example.com' });
    expect(result).toEqual({ success: true, alreadySubscribed: false, pendingConfirmation: false });
    expect(await subscriberOf(t, 'manual@example.com')).toMatchObject({
      status: 'active',
      confirmedAt: expect.any(Number),
    });
    expect(await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').collect())).toEqual([]);
  });

  it('getStats counts pending separately', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'p@example.com' });
    const stats = await t.withIdentity({ subject: adminId as string }).query(api.newsletter.getStats, {});
    expect(stats).toEqual({ total: 1, active: 0, unsubscribed: 0, pending: 1 });
  });
});

describe('confirmation email', () => {
  it('localizes copy and links to the locale-prefixed confirm page', () => {
    expect(newsletterConfirmPath('es', 'abc')).toBe('/newsletter/confirm?token=abc');
    expect(newsletterConfirmPath('en', 'a b')).toBe('/en/newsletter/confirm?token=a%20b');
    expect(toNewsletterLocale('de')).toBe('es');
    expect(toNewsletterLocale('__proto__')).toBe('es');

    const en = buildNewsletterConfirmationEmail({
      locale: 'en',
      confirmUrl: 'https://www.toptech.es/en/newsletter/confirm?token=x',
    });
    expect(en.subject).toBe('Confirm your Career Drop subscription');
    expect(en.html).toContain('href="https://www.toptech.es/en/newsletter/confirm?token=x"');
    expect(en.text).toContain('https://www.toptech.es/en/newsletter/confirm?token=x');
    expect(en.html).not.toMatch(/Confirma tu/);
  });

  it('renders in the brand palette, with dark text on the teal button', () => {
    const { html } = buildNewsletterConfirmationEmail({
      locale: 'es',
      confirmUrl: 'https://www.toptech.es/newsletter/confirm?token=x',
    });
    expect(html).toMatch(/background(-color)?:\s*#FBFAF8/);
    expect(html).toMatch(/font-family:\s*Aspekta, -apple-system/);
    expect(html).toMatch(
      /background(-color)?:\s*#5ABBBD;[^>]*>\s*<a [^>]*[;"\s]color:\s*#2B2D31;[^>]*>\s*Confirmar suscripción</,
    );
    expect(html).not.toMatch(/#FDF8F4|#1A1A1A|#6B7280|#E5E7EB/i);
  });

  it('escapes the URL so a crafted token cannot break out of the anchor', () => {
    const email = buildNewsletterConfirmationEmail({ locale: 'es', confirmUrl: 'https://x/?token="><script>' });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&quot;&gt;&lt;script&gt;');
  });
});

describe('resource download opt-in', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('offers no way for the bridge to activate an address without its confirmation', async () => {
    const t = makeConvexTest();
    await expect(
      t.mutation(api.newsletter.subscribe, {
        ...viaBridge,
        email: 'reader@example.com',
        locale: 'en',
        directOptIn: true,
      } as never),
    ).rejects.toThrow(/directOptIn/);
    expect(await subscriberOf(t, 'reader@example.com')).toBeNull();
  });

  it('never reactivates or reopens an unsubscribed address from the bridge', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'gone@example.com',
        subscribedAt: Date.now(),
        status: 'unsubscribed',
        locale: 'es',
      }),
    );
    const result = await t.mutation(api.newsletter.subscribe, { ...viaBridge, email: 'gone@example.com' });
    expect(result).toMatchObject({ pendingConfirmation: true });
    expect((await subscriberOf(t, 'gone@example.com'))?.status).toBe('unsubscribed');
  });
});
