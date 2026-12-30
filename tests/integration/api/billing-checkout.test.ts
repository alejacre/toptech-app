// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockConvex = {
  query: vi.fn(),
  mutation: vi.fn().mockResolvedValue(undefined),
};
let authOverride: object | null = { email: 'alice@example.com', convex: mockConvex };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: AnyFn) => handler,
}));

vi.mock('@/lib/api/with-auth', () => ({
  withAuth: (handler: AnyFn) => (req: Request) => {
    if (!authOverride) {
      return new Response(JSON.stringify({ success: false, error: 'No autorizado' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    return handler(req, authOverride);
  },
}));

vi.mock('@/lib/billing/stripe', () => ({
  getStripeClient: vi.fn(),
}));

vi.mock('@/lib/constants/billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/constants/billing')>()),
  getStripePriceId: vi.fn().mockReturnValue('price_test_123'),
}));

import { POST } from '@/app/api/billing/checkout/route';
import { getStripeClient } from '@/lib/billing/stripe';
import { makeJsonRequest, silenceConsoleError } from './helpers';

const mockStripe = {
  customers: { create: vi.fn().mockResolvedValue({ id: 'cus_new_123' }) },
  prices: { retrieve: vi.fn().mockResolvedValue({ recurring: null }) },
  promotionCodes: { list: vi.fn().mockResolvedValue({ data: [] }) },
  checkout: {
    sessions: {
      create: vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/s/123' }),
      list: vi.fn().mockResolvedValue({ data: [] }),
      expire: vi.fn().mockResolvedValue({}),
      retrieve: vi.fn().mockResolvedValue({ status: 'open' }),
    },
  },
};

const makeReq = (body: unknown) => makeJsonRequest('http://localhost:3000/api/billing/checkout', body);

function setupAuthenticatedUser(
  opts: {
    hasStripeCustomer?: boolean;
    allowed?: boolean;
    allowPromotionCodes?: boolean;
  } = {},
) {
  authOverride = { email: 'alice@example.com', convex: mockConvex };
  let callIndex = 0;
  mockConvex.query.mockImplementation(async () => {
    callIndex += 1;
    if (callIndex === 1) {
      return { _id: 'user_abc', email: 'alice@example.com', name: 'Test User' };
    }
    if (callIndex === 2) {
      return {
        allowed: opts.allowed ?? true,
        allowPromotionCodes: opts.allowPromotionCodes ?? true,
      };
    }
    return opts.hasStripeCustomer === false ? null : { stripeCustomerId: 'cus_existing' };
  });
}

describe('POST /api/billing/checkout', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'test-bridge-secret';
    restore = silenceConsoleError();
    vi.mocked(getStripeClient).mockReturnValue(mockStripe as never);
    mockStripe.prices.retrieve.mockResolvedValue({ recurring: null });
    mockStripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.stripe.com/s/123' });
    mockStripe.checkout.sessions.list.mockResolvedValue({ data: [] });
    mockStripe.checkout.sessions.expire.mockResolvedValue({});
    mockStripe.promotionCodes.list.mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    restore();
  });

  describe('validation', () => {
    it('returns 500 for invalid planCode', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'elite_6m_1500' }));
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });

    it('refuses a new checkout for the retired Elite plan before touching Stripe', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'elite_3m_500' }));
      expect(res.status).toBe(500);
      expect(mockConvex.query).not.toHaveBeenCalled();
      expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it('refuses a new checkout for the retired monthly Pro plan before touching Stripe', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'pro_monthly_4900' }));
      expect(res.status).toBe(500);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(mockConvex.query).not.toHaveBeenCalled();
      expect(mockStripe.prices.retrieve).not.toHaveBeenCalled();
      expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it('returns 500 for missing planCode', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({}));
      expect(res.status).toBe(500);
    });
  });

  describe('authentication', () => {
    it('returns 401 when not authenticated', async () => {
      authOverride = null;
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(401);
    });
  });

  describe('happy path', () => {
    it('returns checkout URL for pro_3m_150', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.data.url).toContain('stripe.com');
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({ allow_promotion_codes: true }),
        expect.objectContaining({ idempotencyKey: expect.stringMatching(/^checkout:test:user_abc:pro_3m_150:/) }),
      );
    });

    it('counts an anonymous checkout_started once the Stripe session exists (audit CONV-01)', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(200);
      expect(mockConvex.mutation).toHaveBeenCalledWith(expect.anything(), {
        bridgeSecret: 'test-bridge-secret',
        step: 'checkout_started',
      });
    });

    it('still returns the checkout URL when the funnel counter fails', async () => {
      setupAuthenticatedUser();
      mockConvex.mutation.mockImplementation(async (_ref: unknown, args: { step?: string }) => {
        if (args?.step) throw new Error('convex down');
        return undefined;
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(200);
      expect((await res.json()).data.url).toContain('stripe.com');
      // Retried once, then reported to errorLogs rather than swallowed.
      const stepCalls = mockConvex.mutation.mock.calls.filter(([, args]) => (args as { step?: string })?.step);
      expect(stepCalls).toHaveLength(2);
      expect(mockConvex.mutation).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ feature: 'funnel', errorType: 'funnel_record_failed', phase: 'checkout_started' }),
      );
      mockConvex.mutation.mockReset();
      mockConvex.mutation.mockResolvedValue(undefined);
    });

    it('reuses the idempotency key for a repeated identical request (double click)', async () => {
      setupAuthenticatedUser();
      await POST(makeReq({ planCode: 'pro_3m_150', locale: 'es' }));
      setupAuthenticatedUser();
      await POST(makeReq({ planCode: 'pro_3m_150', locale: 'es' }));

      const [first, second] = mockStripe.checkout.sessions.create.mock.calls.map((call) => call[1].idempotencyKey);
      expect(second).toBe(first);
    });

    it('opens a fresh session when the replayed key returns one that is no longer open (paid, refunded, expired)', async () => {
      setupAuthenticatedUser();
      // Stripe replays the original body (status `open`); only a fresh read shows it is spent.
      mockStripe.checkout.sessions.create
        .mockResolvedValueOnce({ id: 'cs_old', status: 'open', url: 'https://checkout.stripe.com/s/old' })
        .mockResolvedValueOnce({ id: 'cs_new', status: 'open', url: 'https://checkout.stripe.com/s/new' });
      mockStripe.checkout.sessions.retrieve
        .mockResolvedValueOnce({ id: 'cs_old', status: 'complete' })
        .mockResolvedValueOnce({ id: 'cs_new', status: 'open' });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', locale: 'es' }));

      expect(res.status).toBe(200);
      expect((await res.json()).data.url).toBe('https://checkout.stripe.com/s/new');
      const [first, second] = mockStripe.checkout.sessions.create.mock.calls.map((call) => call[1].idempotencyKey);
      expect(second).not.toBe(first);
    });

    it('uses a new idempotency key when the request changes, so Stripe does not reject it', async () => {
      setupAuthenticatedUser();
      await POST(makeReq({ planCode: 'pro_3m_150', locale: 'es' }));
      setupAuthenticatedUser({ allowPromotionCodes: false });
      await POST(makeReq({ planCode: 'pro_3m_150', locale: 'en' }));

      const [first, second] = mockStripe.checkout.sessions.create.mock.calls.map((call) => call[1].idempotencyKey);
      expect(second).not.toBe(first);
    });

    it('asks the buyer, on the Stripe page, to request that the service starts now (TRLGDCU art. 98.8)', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(200);
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params.custom_fields).toEqual([
        expect.objectContaining({
          key: 'immediatestart',
          type: 'dropdown',
          optional: false,
          dropdown: { options: [expect.objectContaining({ value: 'requested' })] },
        }),
      ]);
      expect(params.custom_fields[0].label.custom.length).toBeLessThanOrEqual(50);
      expect(params.custom_text.submit.message).toMatch(/14 días/);
      expect(params.custom_text.submit.message.length).toBeLessThanOrEqual(1200);
    });

    it('describes the bought plan above the pay button: one-off Pro, monthly Follow-up (art. 97)', async () => {
      setupAuthenticatedUser();
      await POST(makeReq({ planCode: 'pro_3m_150' }));
      const [pro] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(pro.custom_text.submit.message).toMatch(/no se renueva/);
      expect(pro.custom_text.submit.message).toMatch(/\]\(http:\/\/localhost:3000\/es\/terms\)/);

      mockStripe.checkout.sessions.create.mockClear();
      setupAuthenticatedUser();
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: { interval: 'month' } });
      await POST(makeReq({ planCode: 'followup_monthly_1999' }));
      const [followup] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(followup.custom_text.submit.message).toMatch(/se renueva cada mes/);
    });

    it('words the start request in the checkout language', async () => {
      setupAuthenticatedUser();
      await POST(makeReq({ planCode: 'pro_3m_150', locale: 'en' }));
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params.custom_text.submit.message).toMatch(/14 calendar days/);
    });

    it('stores the checkout language on the session for the confirmation email', async () => {
      setupAuthenticatedUser();
      await POST(makeReq({ planCode: 'pro_3m_150', locale: 'fr' }));
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      // contractVersion: the tools-only contract (no session) this checkout sells; the webhook stores it.
      expect(params.metadata).toEqual({
        planCode: 'pro_3m_150',
        appUserId: 'user_abc',
        env: 'test',
        locale: 'fr',
        contractVersion: 'tools-2026-11',
      });
    });

    it('keeps the subscription metadata of a recurring plan without the language', async () => {
      setupAuthenticatedUser();
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: { interval: 'month' } });
      await POST(makeReq({ planCode: 'followup_monthly_1999', locale: 'en' }));
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params.metadata).toMatchObject({ locale: 'en' });
      expect(params.subscription_data).toEqual({
        metadata: { planCode: 'followup_monthly_1999', appUserId: 'user_abc', env: 'test' },
      });
    });

    it('puts no campaign label in the Stripe URLs or metadata, whatever the client sends', async () => {
      setupAuthenticatedUser();
      const res = await POST(
        makeReq({ planCode: 'pro_3m_150', utm: { utm_source: 'linkedin', utm_campaign: 'oct' }, utm_source: 'x' }),
      );
      expect(res.status).toBe(200);
      const params = mockStripe.checkout.sessions.create.mock.calls[0][0];
      expect(params.success_url).toBe(
        'http://localhost:3000/es/profile/plan?billing=success&session_id={CHECKOUT_SESSION_ID}',
      );
      expect(params.cancel_url).not.toContain('utm_');
      expect(JSON.stringify(params.metadata)).not.toMatch(/linkedin|oct/);
    });

    it('returns to the Italian profile after an Italian checkout', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'pro_3m_150', locale: 'it' }));
      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({ success_url: expect.stringContaining('/it/profile/plan?billing=success') }),
        expect.anything(),
      );
    });

    it('creates a one-off payment checkout for pro_3m_150', async () => {
      setupAuthenticatedUser();
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'payment',
          metadata: expect.objectContaining({ planCode: 'pro_3m_150' }),
          subscription_data: undefined,
        }),
        expect.objectContaining({ idempotencyKey: expect.stringMatching(/^checkout:test:user_abc:pro_3m_150:/) }),
      );
    });

    it('rejects pro_3m_150 when its configured Stripe price is recurring', async () => {
      setupAuthenticatedUser();
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: { interval: 'month' } });
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(500);
      expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it('returns checkout URL for followup_monthly_1999', async () => {
      setupAuthenticatedUser();
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: { interval: 'month' } });
      const res = await POST(makeReq({ planCode: 'followup_monthly_1999' }));
      const data = await res.json();
      expect(data.success).toBe(true);
    });

    it('creates new stripe customer when none exists', async () => {
      authOverride = { email: 'alice@example.com', convex: mockConvex };
      // Reset any mutated state from prior tests
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: null });
      let callIndex = 0;
      mockConvex.query.mockImplementation(async () => {
        callIndex += 1;
        if (callIndex === 1) {
          return { _id: 'user_abc', email: 'alice@example.com', name: 'Test User' };
        }
        if (callIndex === 2) {
          return { allowed: true, allowPromotionCodes: true };
        }
        return null;
      });

      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.data.url).toContain('stripe.com');
      // Stripe customer was created
      expect(mockStripe.customers.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'alice@example.com', name: 'Test User' }),
      );
      // Convex upsert was called to persist the customer ID
      expect(mockConvex.mutation).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          bridgeSecret: 'test-bridge-secret',
          stripeCustomerId: 'cus_new_123',
        }),
      );
    });

    it('closes the open voucher-enabled checkout for another plan before opening one (parallel Pro + Follow-up)', async () => {
      setupAuthenticatedUser();
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: { interval: 'month' } });
      mockStripe.checkout.sessions.list.mockResolvedValue({
        data: [
          { id: 'cs_open_pro', metadata: { appUserId: 'user_abc', planCode: 'pro_3m_150' } },
          {
            id: 'cs_open_followup',
            metadata: { appUserId: 'user_abc', planCode: 'followup_monthly_1999' },
            custom_fields: [{ key: 'immediatestart' }],
          },
        ],
      });

      const res = await POST(makeReq({ planCode: 'followup_monthly_1999' }));

      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.list).toHaveBeenCalledWith(
        expect.objectContaining({ customer: 'cus_existing', status: 'open' }),
      );
      expect(mockStripe.checkout.sessions.expire).toHaveBeenCalledTimes(1);
      expect(mockStripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_open_pro');
      expect(mockStripe.checkout.sessions.expire.mock.invocationCallOrder[0]).toBeLessThan(
        mockStripe.checkout.sessions.create.mock.invocationCallOrder[0],
      );
    });

    it('closes a same-plan session opened before the "start now" request, so it cannot be paid without it', async () => {
      setupAuthenticatedUser();
      mockStripe.checkout.sessions.list.mockResolvedValue({
        data: [{ id: 'cs_legacy_pro', metadata: { appUserId: 'user_abc', planCode: 'pro_3m_150' } }],
      });

      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));

      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_legacy_pro');
    });

    it('still opens the checkout when an old session was completed before it could be closed', async () => {
      setupAuthenticatedUser();
      mockStripe.checkout.sessions.list.mockResolvedValue({
        data: [{ id: 'cs_open_pro', metadata: { appUserId: 'user_abc', planCode: 'pro_3m_150' } }],
      });
      mockStripe.checkout.sessions.expire.mockRejectedValue(new Error('Only open sessions can be expired'));
      mockStripe.prices.retrieve.mockResolvedValue({ recurring: { interval: 'month' } });

      const res = await POST(makeReq({ planCode: 'followup_monthly_1999' }));

      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalled();
    });

    it('disables promotion-code entry after a prior full-discount redemption', async () => {
      setupAuthenticatedUser({ allowPromotionCodes: false });

      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));

      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({ allow_promotion_codes: false }),
        expect.any(Object),
      );
    });
  });

  describe('campaign links (promo code; utm_* never reach Stripe)', () => {
    const PRO_PRICE = {
      id: 'price_test_123',
      product: 'prod_pro',
      unit_amount: 15_000,
      currency: 'eur',
      recurring: null,
    };
    const activePromo = {
      id: 'promo_cyber99',
      active: true,
      expires_at: null,
      max_redemptions: null,
      times_redeemed: 0,
      customer: null,
      restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
      promotion: {
        type: 'coupon',
        coupon: { id: 'cyber', valid: true, percent_off: 34, amount_off: null, currency: null },
      },
    };

    beforeEach(() => {
      mockStripe.prices.retrieve.mockResolvedValue(PRO_PRICE);
    });

    it('applies an active code looked up in Stripe instead of the code field', async () => {
      setupAuthenticatedUser();
      mockStripe.promotionCodes.list.mockResolvedValue({ data: [activePromo] });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      expect(mockStripe.promotionCodes.list).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'CYBER99', active: true }),
      );
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params.discounts).toEqual([{ promotion_code: 'promo_cyber99' }]);
      expect(params).not.toHaveProperty('allow_promotion_codes');
      // The text above the pay button states the price after the code (150 € - 34 % = 99 €), not the list price.
      expect(params.custom_text.submit.message).toMatch(/Pagas 99\s€ \(IVA incluido, con tu código de descuento\)/);
      // The price always comes from the server's configuration, never from the request.
      expect(params.line_items).toEqual([{ price: 'price_test_123', quantity: 1 }]);
    });

    it('falls back to the normal checkout for an unknown or inactive code', async () => {
      setupAuthenticatedUser();
      mockStripe.promotionCodes.list.mockResolvedValue({ data: [] });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'NOPE' }));

      expect(res.status).toBe(200);
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params).not.toHaveProperty('discounts');
      expect(params.allow_promotion_codes).toBe(true);
    });

    it('never sends a malformed code to Stripe', async () => {
      setupAuthenticatedUser();

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER 99; drop' }));

      expect(res.status).toBe(200);
      expect(mockStripe.promotionCodes.list).not.toHaveBeenCalled();
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params.allow_promotion_codes).toBe(true);
    });

    it('applies no link code after a prior full-discount voucher, as the code field', async () => {
      setupAuthenticatedUser({ allowPromotionCodes: false });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      expect(mockStripe.promotionCodes.list).not.toHaveBeenCalled();
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params).not.toHaveProperty('discounts');
      expect(params.allow_promotion_codes).toBe(false);
    });

    it('opens the normal checkout, once, when Stripe refuses the code at session creation', async () => {
      setupAuthenticatedUser();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockStripe.promotionCodes.list.mockResolvedValue({ data: [activePromo] });
      mockStripe.checkout.sessions.create
        .mockRejectedValueOnce(
          Object.assign(new Error('This promotion code cannot be redeemed'), {
            type: 'StripeInvalidRequestError',
            param: 'discounts[0][promotion_code]',
          }),
        )
        .mockResolvedValue({ url: 'https://checkout.stripe.com/s/plain' });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      expect((await res.json()).data.url).toBe('https://checkout.stripe.com/s/plain');
      const calls = mockStripe.checkout.sessions.create.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0][0].discounts).toEqual([{ promotion_code: 'promo_cyber99' }]);
      expect(calls[1][0]).not.toHaveProperty('discounts');
      expect(calls[1][0].allow_promotion_codes).toBe(true);
      // The fallback checkout has no code: back to the list price.
      expect(calls[1][0].custom_text.submit.message).toMatch(/Pagas 150\s€ \(IVA incluido\) en/);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('promo_cyber99'));
      expect(JSON.stringify(warn.mock.calls)).not.toContain('alice@example.com');
      warn.mockRestore();
    });

    it('also recognises a code refusal by its message alone, and never logs that message', async () => {
      setupAuthenticatedUser();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockStripe.promotionCodes.list.mockResolvedValue({ data: [activePromo] });
      mockStripe.checkout.sessions.create
        .mockRejectedValueOnce(
          Object.assign(new Error('This promotion code cannot be applied to this customer'), {
            type: 'StripeInvalidRequestError',
          }),
        )
        .mockResolvedValue({ url: 'https://checkout.stripe.com/s/plain' });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('cannot be applied');
      warn.mockRestore();
    });

    it('surfaces an invalid request that is not about the code, without retrying it', async () => {
      setupAuthenticatedUser();
      mockStripe.promotionCodes.list.mockResolvedValue({ data: [activePromo] });
      mockStripe.checkout.sessions.create.mockRejectedValueOnce(
        Object.assign(new Error('No such price'), { type: 'StripeInvalidRequestError', param: 'line_items[0][price]' }),
      );

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(500);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });

    it('still fails on a Stripe error that is not about the code', async () => {
      setupAuthenticatedUser();
      mockStripe.promotionCodes.list.mockResolvedValue({ data: [activePromo] });
      mockStripe.checkout.sessions.create.mockRejectedValueOnce(
        Object.assign(new Error('Stripe is down'), { type: 'StripeAPIError' }),
      );

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(500);
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });

    it('opens the normal checkout when the code lookup fails on the network, and logs it', async () => {
      setupAuthenticatedUser();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockStripe.promotionCodes.list.mockRejectedValue(
        Object.assign(new Error('connect ETIMEDOUT'), { type: 'StripeConnectionError' }),
      );

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
      expect(params).not.toHaveProperty('discounts');
      expect(params.allow_promotion_codes).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('lookup failed'), 'StripeConnectionError');
      warn.mockRestore();
    });

    it('does not retry a lookup Stripe refuses deterministically (invalid request)', async () => {
      setupAuthenticatedUser();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockStripe.promotionCodes.list.mockRejectedValue(
        Object.assign(new Error('Invalid code parameter'), { type: 'StripeInvalidRequestError' }),
      );

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      expect(mockStripe.promotionCodes.list).toHaveBeenCalledTimes(1);
      expect(mockStripe.checkout.sessions.create.mock.calls[0][0].allow_promotion_codes).toBe(true);
      warn.mockRestore();
    });

    it('retries a lookup once after a network error', async () => {
      setupAuthenticatedUser();
      mockStripe.promotionCodes.list
        .mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { type: 'StripeConnectionError' }))
        .mockResolvedValueOnce({ data: [activePromo] });

      const res = await POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));

      expect(res.status).toBe(200);
      expect(mockStripe.promotionCodes.list).toHaveBeenCalledTimes(2);
      expect(mockStripe.checkout.sessions.create.mock.calls[0][0].discounts).toEqual([
        { promotion_code: 'promo_cyber99' },
      ]);
    });

    it('gives up on a stalled code lookup within the budget and opens the normal checkout', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        setupAuthenticatedUser();
        mockStripe.promotionCodes.list.mockImplementation(() => new Promise(() => undefined));

        const pending = POST(makeReq({ planCode: 'pro_3m_150', promoCode: 'CYBER99' }));
        // Two attempts of 3 s each: well inside the route's 30 s.
        await vi.advanceTimersByTimeAsync(6_500);
        const res = await pending;

        expect(res.status).toBe(200);
        expect(mockStripe.promotionCodes.list).toHaveBeenCalledTimes(2);
        const [params] = mockStripe.checkout.sessions.create.mock.calls[0];
        expect(params).not.toHaveProperty('discounts');
        expect(params.allow_promotion_codes).toBe(true);
      } finally {
        warn.mockRestore();
        vi.useRealTimers();
      }
    });
  });

  describe('duplicate prevention', () => {
    it('returns 409 before calling Stripe when the same plan is already active', async () => {
      setupAuthenticatedUser({ allowed: false });

      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      const data = await res.json();

      expect(res.status).toBe(409);
      expect(data.code).toBe('PLAN_ALREADY_ACTIVE');
      expect(mockStripe.prices.retrieve).not.toHaveBeenCalled();
      expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('returns 500 when stripe throws', async () => {
      setupAuthenticatedUser();
      mockStripe.prices.retrieve.mockRejectedValue(new Error('Stripe down'));
      const res = await POST(makeReq({ planCode: 'pro_3m_150' }));
      expect(res.status).toBe(500);
    });
  });
});
