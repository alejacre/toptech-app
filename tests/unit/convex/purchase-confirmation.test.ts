// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import {
  PURCHASE_CONFIRMATION_MAX_ATTEMPTS,
  PURCHASE_CONFIRMATION_RETRY_DELAYS_MS,
} from '../../../convex/purchaseConfirmations';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const PAID_AT = Date.UTC(2026, 10, 3, 12, 0, 0);
const confirmation = {
  locale: 'en' as const,
  amountTotal: 15_000,
  currency: 'eur',
  immediateStartRequested: true,
  paidAt: PAID_AT,
};

async function seedBuyer(t: ConvexTestHarness, customerId = 'cus_buyer'): Promise<Id<'users'>> {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'buyer@example.com', name: 'Ana' });
    await ctx.db.insert('stripeCustomers', {
      userId,
      stripeCustomerId: customerId,
      email: 'buyer@example.com',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return userId;
  });
}

function checkout(overrides: Record<string, unknown> = {}) {
  return {
    bridgeSecret: BRIDGE_SECRET,
    stripeEventId: 'evt_checkout',
    type: 'checkout.session.completed',
    createdAt: PAID_AT,
    stripeCustomerId: 'cus_buyer',
    stripeCheckoutSessionId: 'cs_buyer',
    status: 'active' as const,
    planCode: 'pro_3m_150' as const,
    purchaseConfirmation: confirmation,
    ...overrides,
  };
}

async function state(t: ConvexTestHarness) {
  return t.run(async (ctx) => ({
    rows: await ctx.db.query('purchaseConfirmations').collect(),
    scheduled: (await ctx.db.system.query('_scheduled_functions').collect()).filter(
      (job) => job.name === 'purchaseConfirmationEmails:send',
    ),
  }));
}

describe('purchase confirmation scheduling', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('records the order and start request once and schedules by session id only, webhook then verify', async () => {
    const t = makeConvexTest();
    const userId = await seedBuyer(t);

    await t.mutation(api.billing.processStripeWebhook, checkout());
    await t.mutation(
      api.billing.processStripeWebhook,
      checkout({ stripeEventId: 'verify_cs_buyer', createdAt: PAID_AT + 1_000 }),
    );

    const { rows, scheduled } = await state(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      stripeCheckoutSessionId: 'cs_buyer',
      userId,
      planCode: 'pro_3m_150',
      ...confirmation,
      emailStatus: 'scheduled',
      attempts: 0,
    });
    expect(rows[0]).not.toHaveProperty('email');
    expect(rows[0]).not.toHaveProperty('name');
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].args[0]).toEqual({ stripeCheckoutSessionId: 'cs_buyer' });
  });

  it('schedules once when verify lands before the webhook', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);

    await t.mutation(api.billing.processStripeWebhook, checkout({ stripeEventId: 'verify_cs_buyer' }));
    await t.mutation(api.billing.processStripeWebhook, checkout({ createdAt: PAID_AT + 1_000 }));

    const { rows, scheduled } = await state(t);
    expect(rows).toHaveLength(1);
    expect(scheduled).toHaveLength(1);
  });

  it('keeps the contract version of a tools-only checkout on the purchase, and none for an old checkout', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);
    await t.mutation(
      api.billing.processStripeWebhook,
      checkout({ purchaseConfirmation: { ...confirmation, contractVersion: 'tools-2026-11' } }),
    );
    expect((await state(t)).rows[0].contractVersion).toBe('tools-2026-11');

    const old = makeConvexTest();
    await seedBuyer(old);
    await old.mutation(api.billing.processStripeWebhook, checkout());
    expect((await state(old)).rows[0]).not.toHaveProperty('contractVersion');
  });

  it('stores Spanish when the checkout carried no locale', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);
    const { locale: _locale, ...withoutLocale } = confirmation;

    await t.mutation(api.billing.processStripeWebhook, checkout({ purchaseConfirmation: withoutLocale }));

    const { rows } = await state(t);
    expect(rows[0].locale).toBe('es');
  });

  it('confirms the monthly follow-up plan', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);

    await t.mutation(
      api.billing.processStripeWebhook,
      checkout({
        planCode: 'followup_monthly_1999',
        stripeSubscriptionId: 'sub_followup',
        purchaseConfirmation: { ...confirmation, amountTotal: 1_999 },
      }),
    );

    const { rows, scheduled } = await state(t);
    expect(rows[0]).toMatchObject({ planCode: 'followup_monthly_1999', amountTotal: 1_999 });
    expect(scheduled).toHaveLength(1);
  });

  it('reschedules a failed confirmation when a later call grants the same checkout', async () => {
    const t = makeConvexTest();
    const userId = await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('purchaseConfirmations', {
        stripeCheckoutSessionId: 'cs_buyer',
        userId,
        planCode: 'pro_3m_150',
        ...confirmation,
        createdAt: PAID_AT,
        emailStatus: 'failed',
        attempts: PURCHASE_CONFIRMATION_MAX_ATTEMPTS,
      }),
    );

    await t.mutation(api.billing.processStripeWebhook, checkout());

    const { rows, scheduled } = await state(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ emailStatus: 'scheduled', attempts: 0 });
    expect(scheduled).toHaveLength(1);
  });

  it('does not resend a sent or possibly sent confirmation', async () => {
    const t = makeConvexTest();
    const userId = await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('purchaseConfirmations', {
        stripeCheckoutSessionId: 'cs_buyer',
        userId,
        planCode: 'pro_3m_150',
        ...confirmation,
        createdAt: PAID_AT,
        emailStatus: 'unconfirmed',
        attempts: PURCHASE_CONFIRMATION_MAX_ATTEMPTS,
      }),
    );

    await t.mutation(api.billing.processStripeWebhook, checkout());

    const { rows, scheduled } = await state(t);
    expect(rows[0].emailStatus).toBe('unconfirmed');
    expect(scheduled).toHaveLength(0);
  });

  it('sends nothing without purchaseConfirmation or for other plans', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);

    await t.mutation(api.billing.processStripeWebhook, checkout({ purchaseConfirmation: undefined }));
    await t.mutation(
      api.billing.processStripeWebhook,
      checkout({ stripeEventId: 'evt_elite6', stripeCheckoutSessionId: 'cs_elite6', planCode: 'elite_6m_1500' }),
    );

    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });

  it('sends nothing for a gift plan (full-discount voucher): no payment and no session to book', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);

    await t.mutation(
      api.billing.processStripeWebhook,
      checkout({ voucherRedemption: { amountDiscount: 15_000, currency: 'eur', promotionCodeId: 'promo_gift' } }),
    );

    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });

  it('sends nothing when the payment was refunded before the checkout landed', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('billingPaymentReversals', {
        stripeEventId: 'evt_refund',
        type: 'charge.refunded',
        stripeCheckoutSessionId: 'cs_buyer',
        createdAt: Date.now(),
      }),
    );

    await t.mutation(api.billing.processStripeWebhook, checkout());

    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });

  it('sends nothing when the plan is stored paused by an open dispute', async () => {
    const t = makeConvexTest();
    await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('billingPaymentReversals', {
        stripeEventId: 'evt_dispute',
        type: 'charge.dispute.created',
        stripeCheckoutSessionId: 'cs_buyer',
        stripeDisputeId: 'dp_1',
        createdAt: Date.now(),
      }),
    );

    await t.mutation(api.billing.processStripeWebhook, checkout());

    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });

  it('sends nothing for an out-of-order event that changes nothing', async () => {
    const t = makeConvexTest();
    const userId = await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'canceled',
        stripeCheckoutSessionId: 'cs_buyer',
        stripeCustomerId: 'cus_buyer',
        lastStripeEventAt: PAID_AT + 60_000,
        createdAt: PAID_AT,
        updatedAt: PAID_AT,
      }),
    );

    await t.mutation(api.billing.processStripeWebhook, checkout());

    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });

  it('sends nothing when the checkout was refused as an overlapping plan', async () => {
    const t = makeConvexTest();
    const userId = await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        stripeCheckoutSessionId: 'cs_original',
        stripeCustomerId: 'cus_buyer',
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        createdAt: Date.now() - 60 * 60 * 1000,
        updatedAt: Date.now() - 60 * 60 * 1000,
      }),
    );

    const result = await t.mutation(api.billing.processStripeWebhook, checkout());

    expect(result).toMatchObject({ overlapPrevented: true });
    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });

  it('sends nothing for a refused second full-discount voucher', async () => {
    const t = makeConvexTest();
    const userId = await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('voucherRedemptions', {
        userId,
        planCode: 'pro_3m_150',
        stripeEventId: 'evt_first',
        stripeCheckoutSessionId: 'cs_first',
        amountDiscount: 15_000,
        status: 'confirmed',
        redeemedAt: Date.now(),
      }),
    );

    const second = await t.mutation(
      api.billing.processStripeWebhook,
      checkout({
        stripeEventId: 'evt_second',
        stripeCheckoutSessionId: 'cs_second',
        planCode: 'elite_3m_500',
        voucherRedemption: { amountDiscount: 50_000, currency: 'eur', promotionCodeId: 'promo_b' },
      }),
    );

    expect(second).toMatchObject({ voucherRejected: true });
    expect(await state(t)).toEqual({ rows: [], scheduled: [] });
  });
});

describe('purchaseConfirmationEmails.send', () => {
  const sendArgs = { stripeCheckoutSessionId: 'cs_buyer' };

  async function seedRow(t: ConvexTestHarness, overrides: Partial<Doc<'purchaseConfirmations'>> = {}) {
    const userId = await seedBuyer(t);
    await t.run((ctx) =>
      ctx.db.insert('purchaseConfirmations', {
        stripeCheckoutSessionId: 'cs_buyer',
        userId,
        planCode: 'pro_3m_150',
        ...confirmation,
        createdAt: PAID_AT,
        emailStatus: 'scheduled',
        attempts: 0,
        ...overrides,
      }),
    );
    return userId;
  }

  async function row(t: ConvexTestHarness) {
    return t.run((ctx) =>
      ctx.db
        .query('purchaseConfirmations')
        .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', 'cs_buyer'))
        .unique(),
    );
  }

  async function retries(t: ConvexTestHarness) {
    return t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter(
        (job) => job.name === 'purchaseConfirmationEmails:send',
      ),
    );
  }

  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://www.toptech.es');
    sendMock.mockResolvedValue({ data: { id: 'email_123' }, error: null, headers: {} });
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    consoleError.mockRestore();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('sends to the account email and name read at send time, once per checkout', async () => {
    const t = makeConvexTest();
    await seedRow(t);

    const result = await t.action(internal.purchaseConfirmationEmails.send, sendArgs);

    expect(result).toEqual({ status: 'sent', providerId: 'email_123' });
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'TŌPTĒCH <admin@toptech.es>',
        replyTo: 'admin@toptech.es',
        to: 'buyer@example.com',
        subject: 'Purchase confirmed: Pro Plan',
        html: expect.stringContaining('https://www.toptech.es/en/profile/plan'),
        text: expect.stringContaining('Thanks for your purchase, Ana.'),
      }),
      { idempotencyKey: 'purchase-confirmation:cs_buyer' },
    );
    expect(await row(t)).toMatchObject({
      emailStatus: 'sent',
      attempts: 1,
      providerId: 'email_123',
      sentAt: expect.any(Number),
    });
  });

  it('sends the tools-only terms for a purchase stamped with the new contract', async () => {
    const t = makeConvexTest();
    await seedRow(t, { contractVersion: 'tools-2026-11', locale: 'es' });

    await t.action(internal.purchaseConfirmationEmails.send, sendArgs);

    const [message] = sendMock.mock.calls[0];
    for (const body of [message.text, message.html]) {
      expect(body).toContain('3 meses de las 6 herramientas');
      expect(body).toContain('Si desistes dentro del plazo, te devolvemos todo.');
    }
    // Only the terms' paragraph about older purchases may name the 120 € and Elite.
    const lines = (message.text as string).split('\n').filter((line) => /120|Elite|sesión 1:1/.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Compras con sesiones de coaching/);
    expect(message.text).not.toMatch(/sesión 1:1/);
  });

  it('sends the old terms for a purchase from the old checkout (no contract version)', async () => {
    const t = makeConvexTest();
    await seedRow(t, { locale: 'es' });

    await t.action(internal.purchaseConfirmationEmails.send, sendArgs);

    const [message] = sendMock.mock.calls[0];
    expect(message.text).toContain('1 sesión 1:1 con Laura y 3 meses de herramientas');
    expect(message.text).toContain('Vale para Pro, Elite, Follow-up y la sesión extra de coaching');
    expect(message.text).not.toContain('/profile/sessions');
  });

  it('does not send again once sent', async () => {
    const t = makeConvexTest();
    await seedRow(t, { emailStatus: 'sent', attempts: 1 });

    await expect(t.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({
      status: 'skipped',
    });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('skips without sending when PURCHASE_CONFIRMATION_EMAILS_ENABLED is exactly false', async () => {
    const t = makeConvexTest();
    await seedRow(t);
    vi.stubEnv('PURCHASE_CONFIRMATION_EMAILS_ENABLED', 'false');

    await expect(t.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({
      status: 'skipped',
    });
    expect(sendMock).not.toHaveBeenCalled();
    expect(await row(t)).toMatchObject({ emailStatus: 'skipped' });
    expect(await retries(t)).toHaveLength(0);
  });

  it('sends when the kill switch is unset or any other value', async () => {
    const t = makeConvexTest();
    await seedRow(t);
    vi.stubEnv('PURCHASE_CONFIRMATION_EMAILS_ENABLED', 'no');

    await expect(t.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toMatchObject({
      status: 'sent',
    });
  });

  it('fails for good when the account has no email (deleted account)', async () => {
    const t = makeConvexTest();
    const userId = await seedRow(t);
    await t.run((ctx) => ctx.db.delete(userId));

    await expect(t.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({ status: 'failed' });
    expect(sendMock).not.toHaveBeenCalled();
    expect(await row(t)).toMatchObject({ emailStatus: 'failed' });
    expect(await retries(t)).toHaveLength(0);
  });

  it('fails for good, without a retry, when Resend refuses the email', async () => {
    const t = makeConvexTest();
    await seedRow(t);
    sendMock.mockResolvedValue({ data: null, error: { message: 'Invalid to', statusCode: 422 }, headers: {} });

    await expect(t.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({ status: 'failed' });
    expect(await row(t)).toMatchObject({ emailStatus: 'failed', attempts: 1 });
    expect(await retries(t)).toHaveLength(0);
    expect(consoleError.mock.calls.flat().join(' ')).not.toContain('buyer@example.com');
  });

  it.each([
    ['a rate limit', { data: null, error: { message: 'Too many', statusCode: 429 }, headers: {} }],
    ['a server error', { data: null, error: { message: 'Down', statusCode: 503 }, headers: {} }],
    ['a timeout', { data: null, error: { message: 'Timed out', statusCode: null }, headers: {} }],
  ])('retries with backoff after %s', async (_label, response) => {
    const t = makeConvexTest();
    await seedRow(t);
    sendMock.mockResolvedValue(response);

    const result = await t.action(internal.purchaseConfirmationEmails.send, sendArgs);

    expect(result.status).toBe('retrying');
    expect(await row(t)).toMatchObject({ emailStatus: 'scheduled', attempts: 1 });
    const scheduled = await retries(t);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].args[0]).toEqual(sendArgs);
    expect(scheduled[0].scheduledTime - Date.now()).toBe(PURCHASE_CONFIRMATION_RETRY_DELAYS_MS[0]);
  });

  it('retries when RESEND_API_KEY is missing, without calling Resend', async () => {
    const t = makeConvexTest();
    await seedRow(t);
    vi.stubEnv('RESEND_API_KEY', '');

    await expect(t.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({
      status: 'retrying',
    });
    expect(sendMock).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('RESEND_API_KEY'));
    expect(await retries(t)).toHaveLength(1);
  });

  it('stops after the last attempt: failed when refused, unconfirmed when it may have gone out', async () => {
    const last = PURCHASE_CONFIRMATION_MAX_ATTEMPTS - 1;

    const refused = makeConvexTest();
    await seedRow(refused, { attempts: last });
    sendMock.mockResolvedValue({ data: null, error: { message: 'Too many', statusCode: 429 }, headers: {} });
    await expect(refused.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({
      status: 'failed',
    });
    expect(await row(refused)).toMatchObject({ emailStatus: 'failed', attempts: PURCHASE_CONFIRMATION_MAX_ATTEMPTS });
    expect(await retries(refused)).toHaveLength(0);

    const uncertain = makeConvexTest();
    await seedRow(uncertain, { attempts: last });
    sendMock.mockRejectedValue(new Error('socket hang up for buyer@example.com'));
    await expect(uncertain.action(internal.purchaseConfirmationEmails.send, sendArgs)).resolves.toEqual({
      status: 'unconfirmed',
    });
    expect(await row(uncertain)).toMatchObject({ emailStatus: 'unconfirmed' });
    expect(await retries(uncertain)).toHaveLength(0);
    expect(consoleError.mock.calls.flat().join(' ')).not.toContain('buyer@example.com');
  });

  it('skips a session that has no confirmation row', async () => {
    const t = makeConvexTest();
    await expect(
      t.action(internal.purchaseConfirmationEmails.send, { stripeCheckoutSessionId: 'cs_none' }),
    ).resolves.toEqual({ status: 'skipped' });
  });
});
