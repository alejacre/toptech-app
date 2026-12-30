// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;

const BRIDGE_SECRET = 'retention-bridge';
const DAY = 24 * 60 * 60 * 1000;

const checkoutPayload = JSON.stringify({
  id: 'evt_1',
  type: 'checkout.session.completed',
  data: {
    object: {
      id: 'cs_1',
      object: 'checkout.session',
      customer: 'cus_1',
      customer_details: { email: 'ana@example.com', name: 'Ana López', address: { city: 'Madrid' } },
      metadata: { planCode: 'pro_3m_150', appUserId: 'user_1' },
      amount_subtotal: 15000,
      amount_total: 0,
      total_details: { amount_discount: 15000 },
      currency: 'eur',
      discounts: [{ promotion_code: 'promo_1', coupon: 'coupon_1' }],
    },
  },
});

async function seedCustomer(t: T) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'ana@example.com' });
    await ctx.db.insert('stripeCustomers', {
      userId,
      stripeCustomerId: 'cus_1',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return userId;
  });
}

describe('billingEvents keep no Stripe payload after processing', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('stores IDs and amounts, not the customer’s name, email or address', async () => {
    const t = makeConvexTest();
    await seedCustomer(t);

    await t.mutation(api.billing.processStripeWebhook, {
      bridgeSecret: BRIDGE_SECRET,
      stripeEventId: 'evt_1',
      type: 'checkout.session.completed',
      createdAt: Date.now(),
      stripeCustomerId: 'cus_1',
      stripeCheckoutSessionId: 'cs_1',
      planCode: 'pro_3m_150',
      status: 'active',
      rawPayload: checkoutPayload,
    });

    const [event] = await t.run((ctx) => ctx.db.query('billingEvents').collect());
    expect(event.status).toBe('processed');
    expect(event.rawPayload).toBeUndefined();
    expect(event.summary).toEqual({
      objectId: 'cs_1',
      customerId: 'cus_1',
      checkoutSessionId: 'cs_1',
      planCode: 'pro_3m_150',
      appUserId: 'user_1',
      promotionCodeId: 'promo_1',
      couponId: 'coupon_1',
      amountSubtotal: 15000,
      amountTotal: 0,
      amountDiscount: 15000,
      currency: 'eur',
    });
    expect(JSON.stringify(event)).not.toMatch(/ana@example.com|Ana López|Madrid/);
  });

  it('keeps the payload of a failed event for debugging until the retention sweep', async () => {
    const t = makeConvexTest();
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await t.mutation(api.billing.processStripeWebhook, {
      bridgeSecret: BRIDGE_SECRET,
      stripeEventId: 'evt_1',
      type: 'checkout.session.completed',
      createdAt: Date.now() - 31 * DAY,
      stripeCustomerId: 'cus_unknown',
      rawPayload: checkoutPayload,
    });
    const [failed] = await t.run((ctx) => ctx.db.query('billingEvents').collect());
    expect(failed.rawPayload).toBe(checkoutPayload);

    await t.mutation(internal.retention.sweep, {});

    const [swept] = await t.run((ctx) => ctx.db.query('billingEvents').collect());
    expect(swept.rawPayload).toBeUndefined();
    expect(swept.summary?.customerId).toBe('cus_1');
    vi.restoreAllMocks();
  });
});

describe('retention sweep', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('deletes terminal AI jobs older than 12 months with their screenshots, keeps recent and active jobs', async () => {
    const t = makeConvexTest();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const screenshot = await t.run((ctx) => ctx.storage.store(new NodeBlob(['png']) as unknown as Blob));
    const { userId, oldJob } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'ana@example.com' });
      const base = {
        userId,
        type: 'linkedin',
        systemPrompt: '',
        userMessage: '',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 1,
        temperature: 0,
        createdAt: Date.now(),
      };
      const oldJob = await ctx.db.insert('aiJobs', { ...base, status: 'completed', imageStorageIds: [screenshot] });
      return { userId, oldJob };
    });
    vi.setSystemTime(new Date('2026-02-01T00:00:00Z'));
    const recentJob = await t.run((ctx) =>
      ctx.db.insert('aiJobs', {
        userId,
        type: 'cvRoast',
        status: 'completed',
        systemPrompt: '',
        userMessage: '',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 1,
        temperature: 0,
        createdAt: Date.now(),
      }),
    );

    await t.mutation(internal.retention.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run(async (ctx) => ({
      old: await ctx.db.get(oldJob),
      recent: await ctx.db.get(recentJob),
      screenshot: await ctx.storage.getUrl(screenshot),
    }));
    expect(left).toEqual({ old: null, recent: expect.objectContaining({ _id: recentJob }), screenshot: null });
  });

  it('deletes feedback, resource downloads and enterprise leads older than 24 months', async () => {
    const t = makeConvexTest();
    vi.setSystemTime(new Date('2024-01-01T00:00:00Z'));
    await t.run(async (ctx) => {
      await ctx.db.insert('feedback', { message: 'old', pageUrl: '/', status: 'new', createdAt: Date.now() });
      await ctx.db.insert('resourceDownloads', { resourceSlug: 'cv', email: 'a@example.com', createdAt: Date.now() });
      await ctx.db.insert('enterpriseLeads', {
        companyName: 'Acme',
        contactName: 'Ana',
        email: 'a@example.com',
        teamSize: '10',
        status: 'new',
        createdAt: Date.now(),
      });
    });
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
    await t.run((ctx) =>
      ctx.db.insert('feedback', { message: 'recent', pageUrl: '/', status: 'new', createdAt: Date.now() }),
    );

    await t.mutation(internal.retention.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run(async (ctx) => ({
      feedback: (await ctx.db.query('feedback').collect()).map((row) => row.message),
      downloads: (await ctx.db.query('resourceDownloads').collect()).length,
      leads: (await ctx.db.query('enterpriseLeads').collect()).length,
    }));
    expect(left).toEqual({ feedback: ['recent'], downloads: 0, leads: 0 });
  });

  it('deletes career diagnostic leads 24 months after submission, keeps recent ones', async () => {
    const t = makeConvexTest();
    const lead = (name: string) => ({
      name,
      email: `${name}@example.com`,
      formVersion: 'v1',
      answers: [{ questionId: 'p1', optionId: 'a' }],
      segment: 'A' as const,
      score: 3,
      maxScore: 10,
      classification: 'warm' as const,
      nextStep: 'cvRoast' as const,
      origin: { utm_source: 'linkedin' },
      consentAt: Date.now(),
      consentVersion: '2026-10',
      locale: 'es',
      status: 'new' as const,
      createdAt: Date.now(),
    });
    vi.setSystemTime(new Date('2024-05-01T00:00:00Z'));
    await t.run((ctx) => ctx.db.insert('careerDiagnosticLeads', lead('old')));
    vi.setSystemTime(new Date('2025-07-01T00:00:00Z'));
    await t.run((ctx) => ctx.db.insert('careerDiagnosticLeads', lead('recent')));
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));

    await t.mutation(internal.retention.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run(async (ctx) =>
      (await ctx.db.query('careerDiagnosticLeads').collect()).map((row) => row.name),
    );
    expect(left).toEqual(['recent']);
  });

  it('never deletes CVs, resumes or job applications', async () => {
    const t = makeConvexTest();
    vi.setSystemTime(new Date('2020-01-01T00:00:00Z'));
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'ana@example.com' });
      await ctx.db.insert('jobApplications', {
        userId,
        company: 'Acme',
        role: 'PM',
        status: 'applied',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));

    await t.mutation(internal.retention.sweep, {});

    expect(await t.run((ctx) => ctx.db.query('jobApplications').collect())).toHaveLength(1);
  });
});

describe('errorLogs carry no email or CV', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  const browserInfo = { userAgent: 'ua', platform: 'p', language: 'es', viewportWidth: 1, viewportHeight: 1 };

  it('records the signed-in account ID instead of the email', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'ana@example.com' }));

    await t.withIdentity({ subject: userId as string }).mutation(api.errorLogs.submit, {
      bridgeSecret: BRIDGE_SECRET,
      feature: 'cvRoast',
      errorType: 'parse_error',
      errorMessage: 'boom',
      browserInfo,
      pageUrl: '/cv-roast',
      phase: 'pdf_parse',
    });

    const [log] = await t.run((ctx) => ctx.db.query('errorLogs').collect());
    expect(log.userId).toBe(userId);
    expect(log).not.toHaveProperty('email');
    expect(log).not.toHaveProperty('cvFileId');
  });

  it('cleanupOld removes expired reports and keeps recent reports', async () => {
    const t = makeConvexTest();
    const [expiredId, recentId] = await t.run(async (ctx) => {
      const base = {
        feature: 'cvRoast',
        errorType: 'parse_error',
        errorMessage: 'report',
        browserInfo,
        pageUrl: '/',
        phase: 'pdf_parse',
        status: 'new' as const,
      };
      return [
        await ctx.db.insert('errorLogs', { ...base, timestamp: Date.now() - 91 * DAY }),
        await ctx.db.insert('errorLogs', { ...base, timestamp: Date.now() }),
      ];
    });
    await t.mutation(internal.errorLogs.cleanupOld, {});
    expect(await t.run((ctx) => ctx.db.get(expiredId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(recentId))).not.toBeNull();
  });

  it('cleanupOld chains full batches until the whole backlog is gone', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert('errorLogs', {
          feature: 'cvRoast',
          errorType: 'parse_error',
          errorMessage: 'report',
          browserInfo,
          pageUrl: '/',
          phase: 'pdf_parse',
          status: 'new',
          timestamp: Date.now() - 91 * DAY,
        });
      }
    });
    expect(await t.mutation(internal.errorLogs.cleanupOld, {})).toEqual({ deleted: 500 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.query('errorLogs').collect())).toEqual([]);
  });
});
