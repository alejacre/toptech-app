// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ConvexError } from 'convex/values';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: AnyFn) => handler,
}));

const mockConvex = { mutation: vi.fn() };
let authOverride: object | null = { email: 'ana@example.com', convex: mockConvex };

vi.mock('@/lib/api/with-auth', () => ({
  withAuth: (handler: AnyFn) => (req: Request) => {
    if (!authOverride) {
      return new Response(JSON.stringify({ success: false, error: 'No autorizado' }), { status: 401 });
    }
    return handler(req, authOverride);
  },
}));

const mockStripe = { subscriptions: { update: vi.fn() } };
vi.mock('@/lib/billing/stripe', () => ({ getStripeClient: () => mockStripe }));

import { POST } from '@/app/api/billing/withdraw/route';
import { silenceConsoleError } from './helpers';

function makeReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/billing/withdraw', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('POST /api/billing/withdraw', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    restore = silenceConsoleError();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'bridge';
    authOverride = { email: 'ana@example.com', convex: mockConvex };
    mockConvex.mutation.mockResolvedValue({ requestedAt: 1, alreadyRequested: false, stopRenewal: null });
    mockStripe.subscriptions.update.mockResolvedValue({});
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    restore();
  });

  it('records the withdrawal as the signed-in user, through the bridge', async () => {
    const response = await POST(makeReq({ subscriptionId: 'sub_row', locale: 'en' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { requestedAt: 1, alreadyRequested: false } });
    expect(mockConvex.mutation).toHaveBeenCalledWith(expect.anything(), {
      subscriptionId: 'sub_row',
      locale: 'en',
      bridgeSecret: 'bridge',
    });
    expect(mockStripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('stops a Follow-up renewal in Stripe at the end of the paid month', async () => {
    mockConvex.mutation.mockResolvedValue({ requestedAt: 1, alreadyRequested: false, stopRenewal: 'sub_stripe' });

    const response = await POST(makeReq({ subscriptionId: 'sub_row' }));

    expect(response.status).toBe(200);
    expect(mockStripe.subscriptions.update).toHaveBeenCalledWith('sub_stripe', { cancel_at_period_end: true });
    expect(mockConvex.mutation).toHaveBeenCalledOnce();
  });

  it('keeps the withdrawal and flags the request for the admin when Stripe fails', async () => {
    mockConvex.mutation
      .mockResolvedValueOnce({ requestedAt: 1, alreadyRequested: false, stopRenewal: 'sub_stripe' })
      .mockResolvedValueOnce(null);
    mockStripe.subscriptions.update.mockRejectedValue(new Error('Stripe down'));

    const response = await POST(makeReq({ subscriptionId: 'sub_row' }));

    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);
    expect(mockConvex.mutation).toHaveBeenCalledTimes(2);
    expect(mockConvex.mutation.mock.calls[1][1]).toEqual({
      subscriptionId: 'sub_row',
      failed: true,
      bridgeSecret: 'bridge',
    });
  });

  it('clears the failure flag when a later click stops the renewal', async () => {
    mockConvex.mutation
      .mockResolvedValueOnce({
        requestedAt: 1,
        alreadyRequested: true,
        stopRenewal: 'sub_stripe',
        renewalStopFailed: true,
      })
      .mockResolvedValueOnce(null);

    const response = await POST(makeReq({ subscriptionId: 'sub_row' }));

    expect(response.status).toBe(200);
    expect(mockStripe.subscriptions.update).toHaveBeenCalledOnce();
    expect(mockConvex.mutation.mock.calls[1][1]).toEqual({
      subscriptionId: 'sub_row',
      failed: false,
      bridgeSecret: 'bridge',
    });
  });

  it('answers 400 for a subscription id Convex cannot read', async () => {
    mockConvex.mutation.mockRejectedValue(
      new Error('ArgumentValidationError: Value does not match validator. Path: .subscriptionId'),
    );
    const response = await POST(makeReq({ subscriptionId: 'not-an-id' }));
    expect(response.status).toBe(400);
  });

  it('answers 409 when the withdrawal no longer applies', async () => {
    mockConvex.mutation.mockRejectedValue(new ConvexError('WITHDRAWAL_PERIOD_OVER'));
    const response = await POST(makeReq({ subscriptionId: 'sub_row' }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('WITHDRAWAL_PERIOD_OVER');
  });

  it('rejects anonymous callers and a body without a subscription', async () => {
    authOverride = null;
    expect((await POST(makeReq({ subscriptionId: 'sub_row' }))).status).toBe(401);
    authOverride = { email: 'ana@example.com', convex: mockConvex };
    expect((await POST(makeReq({}))).status).toBe(400);
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });
});
