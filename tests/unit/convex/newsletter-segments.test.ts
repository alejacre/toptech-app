// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/** Short form answers that land in segment C (no direction). */
const shortLead = {
  bridgeSecret: BRIDGE_SECRET,
  name: 'Ana',
  email: 'ana@example.com',
  formVersion: 'short-v1',
  answers: [
    { questionId: 'breakpoint', optionId: 'noDirection' },
    { questionId: 'timeline', optionId: 'lt3m' },
    { questionId: 'experience', optionId: 'y10plus' },
  ],
  consentVersion: CONSENT_VERSION,
  locale: 'es',
  origin: { utm_source: 'linkedin' },
};

async function subscriberOf(t: ConvexTestHarness, email: string) {
  return t.run((ctx) =>
    ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first(),
  );
}

async function runScheduled(t: ConvexTestHarness) {
  vi.runAllTimers();
  await t.finishInProgressScheduledFunctions();
}

describe('newsletter subscriber segment', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('an existing subscriber takes the segment of their latest diagnostic', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'ana@example.com',
        subscribedAt: 1,
        status: 'active',
        source: 'footer',
        consentVersion: '2026-10-20',
      }),
    );
    await t.mutation(api.careerDiagnosticLeads.submit, shortLead);

    expect(await subscriberOf(t, 'ana@example.com')).toMatchObject({
      status: 'active',
      source: 'footer',
      diagnosticSegment: 'C',
    });
  });

  it('an opted-in lead confirms the newsletter with its diagnostic segment', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...shortLead, marketingOptIn: true });
    await runScheduled(t);
    const token = await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').first());
    await t.mutation(api.newsletter.confirmSubscription, { token: token!.token });

    expect(await subscriberOf(t, 'ana@example.com')).toMatchObject({ status: 'active', diagnosticSegment: 'C' });
  });

  it('someone who did the diagnostic and subscribes later from the footer gets the segment too', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, shortLead);
    await t.mutation(api.newsletter.subscribe, {
      bridgeSecret: BRIDGE_SECRET,
      email: 'ana@example.com',
      source: 'footer',
    });

    expect(await subscriberOf(t, 'ana@example.com')).toMatchObject({ status: 'pending', diagnosticSegment: 'C' });
  });
});

describe('segment erasure', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('erasing the diagnostic of an email also drops the segment copied onto its subscription', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', { email: 'ana@example.com', subscribedAt: 1, status: 'active' }),
    );
    await t.mutation(api.careerDiagnosticLeads.submit, shortLead);
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await t.withIdentity({ subject: adminId as string }).mutation(api.careerDiagnosticLeads.deleteByEmail, {
      email: 'ana@example.com',
    });

    const subscriber = await subscriberOf(t, 'ana@example.com');
    expect(subscriber).toMatchObject({ status: 'active' });
    expect(subscriber?.diagnosticSegment).toBeUndefined();
  });
});
