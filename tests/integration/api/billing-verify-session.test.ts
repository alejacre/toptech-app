// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getFunctionName } from 'convex/server';

const mockConvex = {
  query: vi.fn(),
  mutation: vi.fn().mockResolvedValue({ duplicate: false, status: 'processed' }),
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

import { api } from '../../../convex/_generated/api';
import { POST } from '@/app/api/billing/verify-session/route';
import { getStripeClient } from '@/lib/billing/stripe';
import { makeJsonRequest, silenceConsoleError } from './helpers';

const defaultSession = {
  id: 'cs_test_123',
  customer: 'cus_123',
  created: 1700000000,
  subscription: 'sub_123',
  status: 'complete',
  payment_status: 'paid',
  metadata: { planCode: 'pro_3m_150', appUserId: 'user_alice' },
  line_items: { data: [] },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Convex reads: the caller, their linked Stripe customer, and whether the session already granted. */
function mockReads(opts: { customer?: object | null; alreadyActive?: boolean } = {}) {
  mockConvex.query.mockImplementation((ref: unknown, args: Record<string, unknown> | undefined) => {
    if (getFunctionName(ref as never) === getFunctionName(api.users.currentUser)) {
      return Promise.resolve({ _id: 'user_alice', email: 'alice@example.com' });
    }
    if (args && 'stripeCheckoutSessionId' in args) return Promise.resolve(opts.alreadyActive ?? false);
    return Promise.resolve(opts.customer === undefined ? { stripeCustomerId: 'cus_123' } : opts.customer);
  });
}

const mockStripe = {
  checkout: {
    sessions: {
      retrieve: vi.fn().mockResolvedValue(defaultSession),
    },
  },
  subscriptions: {
    retrieve: vi.fn().mockResolvedValue({ id: 'sub_123', status: 'active' }),
    cancel: vi.fn().mockResolvedValue({}),
  },
};

const makeReq = (body: unknown) => makeJsonRequest('http://localhost:3000/api/billing/verify-session', body);

describe('POST /api/billing/verify-session', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'test-bridge-secret';
    restore = silenceConsoleError();
    authOverride = { email: 'alice@example.com', convex: mockConvex };
    mockConvex.mutation.mockResolvedValue({ duplicate: false, status: 'processed' });
    vi.mocked(getStripeClient).mockReturnValue(mockStripe as never);
    mockReads();
    mockStripe.checkout.sessions.retrieve.mockResolvedValue(defaultSession);
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    restore();
  });

  it('reports a refused second full voucher instead of a successful purchase, and stops its subscription', async () => {
    mockConvex.mutation.mockResolvedValue({ duplicate: false, status: 'processed', voucherRejected: true });

    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(data).toMatchObject({ success: false, code: 'VOUCHER_ALREADY_USED' });
    expect(mockStripe.subscriptions.cancel).toHaveBeenCalledWith('sub_123');
  });

  it('records a failed processing apart, since the mutation rolled back its own record', async () => {
    mockConvex.mutation.mockImplementation(async (ref: unknown) => {
      if (getFunctionName(ref as never) === getFunctionName(api.billing.processStripeWebhook)) {
        throw new Error('Convex down');
      }
      return null;
    });

    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));

    expect(res.status).toBe(500);
    const failure = mockConvex.mutation.mock.calls.find(
      ([ref]) => getFunctionName(ref as never) === getFunctionName(api.billing.recordStripeEventFailure),
    );
    expect(failure?.[1]).toMatchObject({ stripeEventId: 'verify_cs_test_123', error: 'Convex down' });
  });

  it('returns 500 for missing sessionId', async () => {
    const res = await POST(makeReq({}));
    expect(res.status).toBe(500);
  });

  it('returns 401 when not authenticated', async () => {
    authOverride = null;
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(401);
  });

  it('returns 400 when no stripe customer exists', async () => {
    mockReads({ customer: null });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(400);
  });

  describe('linking a Stripe customer to an account without one', () => {
    function noCustomerYet() {
      let linked = false;
      mockConvex.mutation.mockImplementation(async (ref: Parameters<typeof getFunctionName>[0]) => {
        if (getFunctionName(ref) === 'billing:upsertCustomerForCurrentUser') linked = true;
        return { duplicate: false, status: 'processed' };
      });
      mockConvex.query.mockImplementation(async (ref: Parameters<typeof getFunctionName>[0]) => {
        const name = getFunctionName(ref);
        if (name === 'billing:hasActiveSubscriptionForSession') return false;
        if (name === 'users:currentUser') return { _id: 'user_alice' };
        return linked ? { stripeCustomerId: 'cus_123' } : null;
      });
      return () => linked;
    }

    it('refuses a checkout session created for another account and links nothing', async () => {
      const wasLinked = noCustomerYet();
      mockStripe.checkout.sessions.retrieve.mockResolvedValue({
        ...defaultSession,
        metadata: { planCode: 'pro_3m_150', appUserId: 'user_bob' },
      });
      const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
      expect(res.status).toBe(403);
      expect(wasLinked()).toBe(false);
    });

    it('refuses a Payment Link session and links nothing', async () => {
      const wasLinked = noCustomerYet();
      mockStripe.checkout.sessions.retrieve.mockResolvedValue({
        ...defaultSession,
        payment_link: 'plink_123',
        metadata: { appUserId: 'user_alice' },
      });
      const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
      expect(res.status).toBe(403);
      expect(wasLinked()).toBe(false);
    });

    it("links the customer of the caller's own checkout session", async () => {
      const wasLinked = noCustomerYet();
      mockStripe.checkout.sessions.retrieve.mockResolvedValue({
        ...defaultSession,
        metadata: { planCode: 'pro_3m_150', appUserId: 'user_alice' },
      });
      const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
      expect(res.status).toBe(200);
      expect(wasLinked()).toBe(true);
    });
  });

  it('returns 403 when session customer does not match', async () => {
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      id: 'cs_test_123',
      customer: 'cus_OTHER',
      created: 1700000000,
      subscription: null,
      metadata: {},
      status: 'complete',
      payment_status: 'paid',
      line_items: { data: [] },
    });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(403);
  });

  it('returns success for valid session', async () => {
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    const data = await res.json();
    expect(data.success).toBe(true);
  });

  it('calls processStripeWebhook mutation', async () => {
    await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(mockConvex.mutation).toHaveBeenCalled();
    const args = mockConvex.mutation.mock.calls[0]?.[1];
    expect(args.stripeEventId).toBe('verify_cs_test_123');
    expect(args.planCode).toBe('pro_3m_150');
    expect(args.status).toBe('active');
    expect(args.bridgeSecret).toBe('test-bridge-secret');
  });

  it('returns 500 when Convex persists the event as failed', async () => {
    mockConvex.mutation.mockResolvedValueOnce({ duplicate: false, status: 'failed' });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(500);
  });

  it('returns 500 when Convex does not confirm persistence', async () => {
    mockConvex.mutation.mockResolvedValueOnce(undefined);
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(500);
  });

  it('counts the pro_3m_150 period from the charge time', async () => {
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      ...defaultSession,
      payment_intent: { id: 'pi_1', latest_charge: { id: 'ch_1', created: 1700000600 } },
    });
    await POST(makeReq({ sessionId: 'cs_test_123' }));
    const args = mockConvex.mutation.mock.calls[0]?.[1];
    expect(args.currentPeriodEnd).toBe(1700000600 * 1000 + 90 * DAY_MS);
  });

  it('counts a fully discounted checkout (no charge) from the session creation', async () => {
    await POST(makeReq({ sessionId: 'cs_test_123' }));
    const args = mockConvex.mutation.mock.calls[0]?.[1];
    expect(args.currentPeriodEnd).toBe(1700000000 * 1000 + 90 * DAY_MS);
  });

  it("refuses another user's paid session and links nothing", async () => {
    mockReads({ customer: null });
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      ...defaultSession,
      customer: 'cus_victim',
      metadata: { planCode: 'pro_3m_150', appUserId: 'user_victim' },
    });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(403);
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it('refuses a session with no app owner (e.g. created outside the app)', async () => {
    mockReads({ customer: null });
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      ...defaultSession,
      customer: 'cus_stranger',
      metadata: {},
    });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(403);
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it('refuses a Payment Link session and links nothing', async () => {
    mockReads({ customer: null });
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      ...defaultSession,
      customer: 'cus_link_buyer',
      payment_link: 'plink_coaching',
    });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(403);
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it('returns 400 when payment is not complete', async () => {
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      ...defaultSession,
      status: 'open',
      payment_status: 'unpaid',
    });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    expect(res.status).toBe(400);
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it('returns early when subscription already active', async () => {
    mockReads({ alreadyActive: true });
    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.alreadyProcessed).toBe(true);
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it('omits currentPeriodEnd for followup_monthly_1999', async () => {
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      id: 'cs_test_123',
      customer: 'cus_123',
      created: 1700000000,
      subscription: 'sub_123',
      status: 'complete',
      payment_status: 'paid',
      metadata: { planCode: 'followup_monthly_1999', appUserId: 'user_alice' },
      line_items: { data: [] },
    });
    await POST(makeReq({ sessionId: 'cs_test_123' }));
    const args = mockConvex.mutation.mock.calls[0]?.[1];
    expect(args.currentPeriodEnd).toBeUndefined();
  });

  it('passes the purchase confirmation built from the session, dated at the charge', async () => {
    mockStripe.checkout.sessions.retrieve.mockResolvedValue({
      ...defaultSession,
      amount_total: 15_000,
      currency: 'eur',
      payment_intent: { id: 'pi_123', latest_charge: { id: 'ch_123', created: 1700000600 } },
      metadata: { ...defaultSession.metadata, locale: 'en' },
      customer_details: { email: 'alice@example.com', name: 'Alice' },
      custom_fields: [{ key: 'immediatestart', type: 'dropdown', dropdown: { value: 'requested' } }],
    });

    const res = await POST(makeReq({ sessionId: 'cs_test_123' }));

    expect(res.status).toBe(200);
    const args = mockConvex.mutation.mock.calls.find(
      ([ref]) => getFunctionName(ref as never) === getFunctionName(api.billing.processStripeWebhook),
    )?.[1];
    expect(args.purchaseConfirmation).toEqual({
      locale: 'en',
      amountTotal: 15_000,
      currency: 'eur',
      immediateStartRequested: true,
      paidAt: 1700000600 * 1000,
    });
  });
});
