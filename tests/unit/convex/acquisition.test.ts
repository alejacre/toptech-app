// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';
import type { WithoutSystemFields } from 'convex/server';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { SIGNUP_SCAN_LIMIT } from '../../../convex/acquisition';
import { canonicalReferrerHost, NO_SOURCE, normalizeLabel, UNATTRIBUTED_SOURCE } from '../../../convex/lib/acquisition';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

async function seedAdmin(t: ReturnType<typeof makeConvexTest>) {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string });
}

/** A paid plan row as the Stripe webhook writes it. */
function stripePlan(
  userId: Id<'users'>,
  fields: Partial<WithoutSystemFields<Doc<'billingSubscriptions'>>> = {},
): WithoutSystemFields<Doc<'billingSubscriptions'>> {
  const now = Date.now();
  return {
    userId,
    planCode: 'pro_3m_150',
    status: 'active',
    stripeCheckoutSessionId: `cs_${userId}`,
    expiresAt: now + 90 * DAY_MS,
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

describe('normalizeLabel', () => {
  it('drops labels that would pose as the synthetic report rows', () => {
    expect(normalizeLabel('(unattributed)')).toBeUndefined();
    expect(normalizeLabel('  (Referral: evil.com)')).toBeUndefined();
    expect(normalizeLabel('(ad click: gclid)')).toBeUndefined();
    expect(normalizeLabel('linkedin (oct)')).toBe('linkedin (oct)');
  });

  it('caps on code points, so a cut never leaves half an emoji', () => {
    expect(normalizeLabel(`${'a'.repeat(99)}😀😀`)).toBe(`${'a'.repeat(99)}😀`);
  });

  it('strips invisible format characters before trimming and the synthetic-row guard', () => {
    expect(normalizeLabel('\u200Blinked\u200Din\u200F')).toBe('linkedin');
    expect(normalizeLabel('\u202Egoogle\u2066')).toBe('google');
    expect(normalizeLabel('\u200B (unattributed)')).toBeUndefined();
    expect(normalizeLabel('\uFEFF')).toBeUndefined();
  });
});

describe('canonicalReferrerHost', () => {
  it('folds the hosts one network sends traffic from into one name', () => {
    expect(canonicalReferrerHost('www.linkedin.com')).toBe('linkedin.com');
    expect(canonicalReferrerHost('lnkd.in')).toBe('linkedin.com');
    expect(canonicalReferrerHost('com.linkedin.android')).toBe('linkedin.com');
    expect(canonicalReferrerHost('l.instagram.com')).toBe('instagram.com');
    expect(canonicalReferrerHost('l.facebook.com')).toBe('facebook.com');
    expect(canonicalReferrerHost('lm.facebook.com')).toBe('facebook.com');
    expect(canonicalReferrerHost('m.facebook.com')).toBe('facebook.com');
    expect(canonicalReferrerHost('www.google.es')).toBe('google.com');
    expect(canonicalReferrerHost('google.co.uk')).toBe('google.com');
    expect(canonicalReferrerHost('www.google.com.mx')).toBe('google.com');
    expect(canonicalReferrerHost('WWW.Reddit.com')).toBe('reddit.com');
    expect(canonicalReferrerHost('google.evil.com')).toBe('google.evil.com');
    expect(canonicalReferrerHost('notgoogle.es')).toBe('notgoogle.es');
  });

  it("folds only Google's country search domains, not its other top-level domains", () => {
    expect(canonicalReferrerHost('google.org')).toBe('google.org');
    expect(canonicalReferrerHost('www.google.dev')).toBe('google.dev');
    expect(canonicalReferrerHost('google.net')).toBe('google.net');
    expect(canonicalReferrerHost('google.co.abc')).toBe('google.co.abc');
    expect(canonicalReferrerHost('google.de')).toBe('google.com');
    expect(canonicalReferrerHost('www.google.cat')).toBe('google.com');
  });
});

describe('acquisition.recordFirstTouch', () => {
  it('never stores a spoofed synthetic source', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'spoof@test.com', createdAt: Date.now() }));
    const asUser = t.withIdentity({ subject: userId as string });

    const empty = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: '(unattributed)',
      capturedAt: Date.now(),
    });
    const recorded = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: '(referral: evil.com)',
      campaign: 'oct',
      capturedAt: Date.now(),
    });

    expect(empty).toBe('empty');
    expect(recorded).toBe('recorded');
    const [stored] = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(stored.source).toBeUndefined();
    expect(stored.campaign).toBe('oct');
  });

  it('keeps the first campaign a new account arrived from', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'new@test.com', createdAt: Date.now() }));
    const asUser = t.withIdentity({ subject: userId as string });

    const first = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'LinkedIn',
      medium: 'post',
      campaign: 'lanzamiento_oct',
      landingPath: '/es',
      capturedAt: Date.now() - HOUR_MS,
    });
    const second = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'google',
      medium: 'cpc',
      capturedAt: Date.now(),
    });

    expect(first).toBe('recorded');
    expect(second).toBe('already_recorded');
    const stored = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      userId,
      source: 'linkedin',
      medium: 'post',
      campaign: 'lanzamiento_oct',
      landingPath: '/es',
    });
  });

  it('ignores a campaign link opened by an account older than a day', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'old@test.com', createdAt: Date.now() - 2 * 24 * HOUR_MS }),
    );

    const result = await t
      .withIdentity({ subject: userId as string })
      .mutation(api.acquisition.recordFirstTouch, { source: 'newsletter', capturedAt: Date.now() });

    expect(result).toBe('too_late');
    expect(await t.run((ctx) => ctx.db.query('userAcquisition').collect())).toHaveLength(0);
  });

  it('rejects anonymous callers', async () => {
    const t = makeConvexTest();
    await expect(
      t.mutation(api.acquisition.recordFirstTouch, { source: 'linkedin', capturedAt: Date.now() }),
    ).rejects.toThrow('Not authenticated');
  });

  it('keeps only bounded labels, a bare host and a path without query string', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'new@test.com', createdAt: Date.now() }));

    const result = await t.withIdentity({ subject: userId as string }).mutation(api.acquisition.recordFirstTouch, {
      source: `  Insta\u0000gram  ${'x'.repeat(300)}`,
      clickIdType: 'fbclid',
      referrerHost: 'https://evil.example/path',
      landingPath: '/es/precios?email=ana@test.com#top',
      capturedAt: Date.now() + 10 * 24 * HOUR_MS,
    });

    expect(result).toBe('recorded');
    const [stored] = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(stored.source).toHaveLength(100);
    expect(stored.source?.startsWith('instagram xxx')).toBe(true);
    expect(stored.clickIdType).toBe('fbclid');
    expect(stored.referrerHost).toBeUndefined();
    expect(stored.landingPath).toBe('/es/precios');
    expect(stored.capturedAt).toBe(stored.recordedAt);
  });

  it('stores nothing when the visit carries no campaign, click ID or referrer', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'new@test.com', createdAt: Date.now() }));

    const result = await t.withIdentity({ subject: userId as string }).mutation(api.acquisition.recordFirstTouch, {
      landingPath: '/es',
      source: '   ',
      capturedAt: Date.now(),
    });

    expect(result).toBe('empty');
  });
});

describe('acquisition.recordFirstTouch timing', () => {
  async function signedUpUser(t: ReturnType<typeof makeConvexTest>, signedUpAgoMs: number) {
    const signupAt = Date.now() - signedUpAgoMs;
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'new@test.com', createdAt: signupAt, signupCompletedAt: signupAt }),
    );
    return t.withIdentity({ subject: userId as string });
  }

  it('refuses a touch captured more than 5 minutes after the sign-up', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, 20 * MINUTE_MS);

    const result = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'newsletter',
      capturedAt: Date.now() - 10 * MINUTE_MS,
      ageMs: 10 * MINUTE_MS,
    });

    expect(result).toBe('too_late');
    expect(await t.run((ctx) => ctx.db.query('userAcquisition').collect())).toHaveLength(0);
  });

  it('keeps a touch re-read right after sign-up (OAuth return, offer resume)', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, 20 * MINUTE_MS);

    const result = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'linkedin',
      capturedAt: Date.now() - 17 * MINUTE_MS,
      ageMs: 17 * MINUTE_MS,
    });

    expect(result).toBe('recorded');
  });

  it('dates the touch on the server clock from ageMs, whatever the browser clock says', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, 20 * MINUTE_MS);
    const before = Date.now();

    // The browser clock runs two hours fast: capturedAt is in the server's future.
    const result = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'linkedin',
      capturedAt: Date.now() + 2 * HOUR_MS - 30 * MINUTE_MS,
      ageMs: 30 * MINUTE_MS,
    });

    expect(result).toBe('recorded');
    const [stored] = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(stored.capturedAt).toBeGreaterThanOrEqual(before - 30 * MINUTE_MS);
    expect(stored.capturedAt).toBeLessThanOrEqual(stored.recordedAt - 30 * MINUTE_MS);
  });

  it('judges an old client without ageMs by capturedAt', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, 20 * MINUTE_MS);

    const late = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'newsletter',
      capturedAt: Date.now() - 5 * MINUTE_MS,
    });
    const onTime = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'linkedin',
      capturedAt: Date.now() - HOUR_MS,
    });

    expect(late).toBe('too_late');
    expect(onTime).toBe('recorded');
    const [stored] = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(stored.source).toBe('linkedin');
  });

  it('answers stale for a touch older than 30 days and stores nothing', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, MINUTE_MS);

    const byAge = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'linkedin',
      capturedAt: Date.now() - 31 * DAY_MS,
      ageMs: 31 * DAY_MS,
    });
    const byTimestamp = await asUser.mutation(api.acquisition.recordFirstTouch, {
      source: 'linkedin',
      capturedAt: Date.now() - 31 * DAY_MS,
    });

    expect(byAge).toBe('stale');
    expect(byTimestamp).toBe('stale');
    expect(await t.run((ctx) => ctx.db.query('userAcquisition').collect())).toHaveLength(0);
  });

  it('keeps the original capture time of a 29-day-old touch', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, MINUTE_MS);
    const capturedAt = Date.now() - 29 * DAY_MS;

    expect(await asUser.mutation(api.acquisition.recordFirstTouch, { source: 'linkedin', capturedAt })).toBe(
      'recorded',
    );
    const [stored] = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(stored.capturedAt).toBe(capturedAt);
  });

  it.each([Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects a capture time or age of %s instead of storing it',
    async (value) => {
      const t = makeConvexTest();
      const asUser = await signedUpUser(t, MINUTE_MS);

      await expect(
        asUser.mutation(api.acquisition.recordFirstTouch, { source: 'linkedin', capturedAt: value }),
      ).rejects.toThrow('INVALID_CAPTURED_AT');
      await expect(
        asUser.mutation(api.acquisition.recordFirstTouch, { source: 'linkedin', capturedAt: Date.now(), ageMs: value }),
      ).rejects.toThrow('INVALID_CAPTURED_AT');
      expect(await t.run((ctx) => ctx.db.query('userAcquisition').collect())).toEqual([]);
    },
  );

  it('rejects a capture time that is not a number', async () => {
    const t = makeConvexTest();
    const asUser = await signedUpUser(t, MINUTE_MS);

    await expect(
      asUser.mutation(api.acquisition.recordFirstTouch, { source: 'linkedin', capturedAt: Number.NaN }),
    ).rejects.toThrow('INVALID_CAPTURED_AT');
    await expect(
      asUser.mutation(api.acquisition.recordFirstTouch, {
        source: 'linkedin',
        capturedAt: Date.now(),
        ageMs: Number.NaN,
      }),
    ).rejects.toThrow('INVALID_CAPTURED_AT');
  });

  it('measures the one-day window from the verified sign-up, not the pending insert', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'late.otp@test.com',
        createdAt: Date.now() - 2 * DAY_MS,
        signupCompletedAt: Date.now() - MINUTE_MS,
      }),
    );

    const result = await t.withIdentity({ subject: userId as string }).mutation(api.acquisition.recordFirstTouch, {
      source: 'linkedin',
      capturedAt: Date.now() - 2 * DAY_MS - MINUTE_MS,
    });

    expect(result).toBe('recorded');
  });
});

describe('acquisition.forgetFirstTouch', () => {
  it("deletes only the caller's touch", async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const [userId, otherId] = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'a@test.com' });
      const otherId = await ctx.db.insert('users', { email: 'b@test.com' });
      await ctx.db.insert('userAcquisition', { userId, source: 'linkedin', capturedAt: now, recordedAt: now });
      await ctx.db.insert('userAcquisition', { userId: otherId, source: 'google', capturedAt: now, recordedAt: now });
      return [userId, otherId];
    });
    const asUser = t.withIdentity({ subject: userId as string });

    expect(await asUser.mutation(api.acquisition.forgetFirstTouch, {})).toBe('deleted');
    expect(await asUser.mutation(api.acquisition.forgetFirstTouch, {})).toBe('none');
    const left = await t.run((ctx) => ctx.db.query('userAcquisition').collect());
    expect(left.map((row) => row.userId)).toEqual([otherId]);
  });

  it('rejects anonymous callers', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.acquisition.forgetFirstTouch, {})).rejects.toThrow('Not authenticated');
  });
});

describe('acquisition.getStats', () => {
  it('counts signups, onboarding and paying users per campaign, leaving untracked users unattributed', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const adminId = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const linkedinPaid = await ctx.db.insert('users', {
        email: 'a@test.com',
        signupCompletedAt: now,
        onboardedAt: now,
      });
      const linkedinFree = await ctx.db.insert('users', { email: 'b@test.com', signupCompletedAt: now });
      const googleAd = await ctx.db.insert('users', { email: 'c@test.com', signupCompletedAt: now });
      await ctx.db.insert('users', { email: 'organic@test.com', signupCompletedAt: now });

      const touch = { capturedAt: now, recordedAt: now };
      await ctx.db.insert('userAcquisition', {
        userId: linkedinPaid,
        source: 'linkedin',
        medium: 'post',
        campaign: 'oct',
        ...touch,
      });
      await ctx.db.insert('userAcquisition', {
        userId: linkedinFree,
        source: 'linkedin',
        medium: 'post',
        campaign: 'oct',
        ...touch,
      });
      await ctx.db.insert('userAcquisition', { userId: googleAd, clickIdType: 'gclid', ...touch });

      await ctx.db.insert('userProfiles', {
        userId: linkedinPaid,
        summary: 'x',
        rawResponses: [],
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('billingSubscriptions', {
        userId: linkedinPaid,
        planCode: 'pro_monthly_4900',
        status: 'active',
        stripeSubscriptionId: 'sub_paid',
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('billingSubscriptions', {
        userId: linkedinFree,
        planCode: 'pro_monthly_4900',
        status: 'incomplete',
        stripeSubscriptionId: 'sub_incomplete',
        createdAt: now,
        updatedAt: now,
      });
      return adminId;
    });

    const stats = await t.withIdentity({ subject: adminId as string }).query(api.acquisition.getStats, { days: 30 });

    expect(stats.totals).toEqual({ signups: 4, attributed: 3, tagged: 2, onboarded: 1, paid: 1 });
    expect(stats.truncated).toBe(false);
    expect(stats.campaigns).toEqual([
      { source: 'linkedin', medium: 'post', campaign: 'oct', signups: 2, onboarded: 1, paid: 1 },
      { source: '(ad click: gclid)', medium: null, campaign: null, signups: 1, onboarded: 0, paid: 0 },
      { source: '(unattributed)', medium: null, campaign: null, signups: 1, onboarded: 0, paid: 0 },
    ]);
  });

  it('groups a touch with a campaign but no source under (no source), not (unattributed)', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const adminId = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true });
      const tagged = await ctx.db.insert('users', { email: 'a@test.com', signupCompletedAt: now });
      await ctx.db.insert('users', { email: 'organic@test.com', signupCompletedAt: now });
      await ctx.db.insert('userAcquisition', {
        userId: tagged,
        medium: 'social',
        campaign: 'oct',
        capturedAt: now,
        recordedAt: now,
      });
      return adminId;
    });

    const stats = await t.withIdentity({ subject: adminId as string }).query(api.acquisition.getStats, { days: 30 });

    expect(stats.totals.attributed).toBe(1);
    expect(stats.campaigns).toEqual([
      { source: NO_SOURCE, medium: 'social', campaign: 'oct', signups: 1, onboarded: 0, paid: 0 },
      { source: UNATTRIBUTED_SOURCE, medium: null, campaign: null, signups: 1, onboarded: 0, paid: 0 },
    ]);
  });

  it('is admin-only', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'u@test.com' }));
    await expect(t.withIdentity({ subject: userId as string }).query(api.acquisition.getStats, {})).rejects.toThrow(
      'Not authorized',
    );
  });

  it('leaves out pending password sign-ups and seeded rows that never signed in', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'pending@test.com', signupPendingVerification: true });
      await ctx.db.insert('users', { email: 'seeded.tester@test.com', isTester: true });
      // A row from before signupCompletedAt existed: its auth account proves the sign-up.
      const legacy = await ctx.db.insert('users', { email: 'legacy@test.com' });
      await ctx.db.insert('authAccounts', { userId: legacy, provider: 'google', providerAccountId: 'g-1' });
      await ctx.db.insert('users', { email: 'new@test.com', signupCompletedAt: now });
    });

    const stats = await (await seedAdmin(t)).query(api.acquisition.getStats, { days: 30 });

    expect(stats.totals.signups).toBe(2);
  });

  it('counts as paying only money received', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      const user = (email: string) => ctx.db.insert('users', { email, signupCompletedAt: now });

      const paidOneOff = await user('paid@test.com');
      await ctx.db.insert('billingSubscriptions', stripePlan(paidOneOff));

      const voucher = await user('voucher@test.com');
      await ctx.db.insert('billingSubscriptions', stripePlan(voucher, { stripeCheckoutSessionId: 'cs_gift' }));
      await ctx.db.insert('voucherRedemptions', {
        userId: voucher,
        planCode: 'pro_3m_150',
        stripeEventId: 'evt_gift',
        stripeCheckoutSessionId: 'cs_gift',
        amountDiscount: 15000,
        status: 'confirmed',
        redeemedAt: now,
      });

      const provisioned = await user('provisioned@test.com');
      await ctx.db.insert('billingSubscriptions', stripePlan(provisioned, { stripeCheckoutSessionId: undefined }));

      const refundedOneOff = await user('refunded@test.com');
      await ctx.db.insert('billingSubscriptions', stripePlan(refundedOneOff, { status: 'canceled' }));

      const disputed = await user('disputed@test.com');
      await ctx.db.insert(
        'billingSubscriptions',
        stripePlan(disputed, { status: 'canceled', disputeHold: { status: 'active', pausedAt: now } }),
      );

      const withdrawn = await user('withdrawn@test.com');
      const withdrawnPlan = await ctx.db.insert(
        'billingSubscriptions',
        stripePlan(withdrawn, {
          planCode: 'pro_monthly_4900',
          status: 'canceled',
          stripeSubscriptionId: 'sub_withdrawn',
          stripeCheckoutSessionId: undefined,
        }),
      );
      await ctx.db.insert('withdrawalRequests', {
        userId: withdrawn,
        billingSubscriptionId: withdrawnPlan,
        planCode: 'pro_monthly_4900',
        requestedAt: now,
        status: 'refunded',
        source: 'in_app',
      });

      // A monthly plan the customer canceled after paying a month.
      const churned = await user('churned@test.com');
      await ctx.db.insert(
        'billingSubscriptions',
        stripePlan(churned, {
          planCode: 'pro_monthly_4900',
          status: 'canceled',
          stripeSubscriptionId: 'sub_churned',
          stripeCheckoutSessionId: undefined,
        }),
      );

      // The extra coaching session sold through a Payment Link: no plan row.
      const paymentLink = await user('coaching@test.com');
      await ctx.db.insert('billingEvents', {
        stripeEventId: 'evt_plink',
        type: 'checkout.session.completed',
        status: 'processed',
        createdAt: now,
        processedAt: now,
        userId: paymentLink,
        stripeCheckoutSessionId: 'cs_plink',
      });
    });

    const stats = await (await seedAdmin(t)).query(api.acquisition.getStats, { days: 30 });

    expect(stats.totals).toMatchObject({ signups: 8, paid: 3 });
  });

  it('counts onboarding from the onboardedAt stamp, reading the profile only for older rows', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'a@test.com', signupCompletedAt: now, onboardedAt: now });
      await ctx.db.insert('users', { email: 'b@test.com', signupCompletedAt: now });
      // From before both stamps existed: an auth account and a profile row.
      const legacy = await ctx.db.insert('users', { email: 'legacy@test.com' });
      await ctx.db.insert('authAccounts', { userId: legacy, provider: 'google', providerAccountId: 'g-2' });
      await ctx.db.insert('userProfiles', {
        userId: legacy,
        summary: 'x',
        rawResponses: [],
        createdAt: now,
        updatedAt: now,
      });
    });

    const stats = await (await seedAdmin(t)).query(api.acquisition.getStats, { days: 30 });

    expect(stats.totals).toMatchObject({ signups: 3, onboarded: 2 });
  });

  it('bounds the signup read so its per-signup lookups stay inside one Convex query', () => {
    // Worst case per signup: auth account, profile, plans, plus voucher and
    // withdrawal for two plans; four fixed reads (users, touches, two sale types).
    const PER_SIGNUP_READS = 3 + 2 * 2;
    expect(SIGNUP_SCAN_LIMIT * PER_SIGNUP_READS + 4).toBeLessThanOrEqual(4096);
  });

  it('reads a bounded number of signups and says when it stopped early', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const admin = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i <= SIGNUP_SCAN_LIMIT; i += 1) {
        await ctx.db.insert('users', { email: `u${i}@test.com`, signupCompletedAt: now });
      }
    });

    const stats = await admin.query(api.acquisition.getStats, { days: 30 });

    expect(stats.truncated).toBe(true);
    expect(stats.totals.signups).toBe(SIGNUP_SCAN_LIMIT);
  });

  it('groups referrals by canonical host, counts tagged links apart and does not treat fbclid as an ad click', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      const touch = async (fields: Record<string, string>) => {
        const userId = await ctx.db.insert('users', { email: `${Math.random()}@test.com`, signupCompletedAt: now });
        await ctx.db.insert('userAcquisition', { userId, ...fields, capturedAt: now, recordedAt: now });
      };
      await touch({ referrerHost: 'www.linkedin.com' });
      await touch({ referrerHost: 'linkedin.com' });
      await touch({ referrerHost: 'lnkd.in' });
      await touch({ clickIdType: 'fbclid', referrerHost: 'l.instagram.com' });
      await touch({ clickIdType: 'fbclid' });
      await touch({ clickIdType: 'gclid', referrerHost: 'www.google.es' });
      await touch({ source: 'newsletter', medium: 'email' });
    });

    const stats = await (await seedAdmin(t)).query(api.acquisition.getStats, { days: 30 });

    expect(stats.totals).toMatchObject({ signups: 7, attributed: 7, tagged: 1 });
    expect(stats.campaigns.map(({ source, signups }) => [source, signups])).toEqual([
      ['(referral: linkedin.com)', 3],
      ['(ad click: gclid)', 1],
      ['(no source)', 1],
      ['(referral: instagram.com)', 1],
      ['newsletter', 1],
    ]);
  });
});
