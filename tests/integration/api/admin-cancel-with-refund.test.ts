import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: AnyFn) => handler,
}));

const mockConvex = { query: vi.fn(), mutation: vi.fn() };
let authOverride: object | null = { email: 'admin@test.com', convex: mockConvex };

vi.mock('@/lib/api/with-auth', () => ({
  withAuth: (handler: AnyFn) => (req: Request) => {
    if (!authOverride) {
      return new Response(JSON.stringify({ success: false, error: 'No autorizado' }), { status: 401 });
    }
    return handler(req, authOverride);
  },
}));

vi.mock('@/lib/billing/stripe', () => ({ getStripeClient: vi.fn(() => ({})) }));

const mockCancelWithRefund = vi.fn();
vi.mock('@/lib/billing/cancel-with-refund', () => ({
  cancelSubscriptionWithRefund: (...args: unknown[]) => mockCancelWithRefund(...args),
}));

import { POST } from '@/app/api/admin/billing/cancel-with-refund/route';
import { silenceConsoleError } from './helpers';

function makeReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/admin/billing/cancel-with-refund', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('POST /api/admin/billing/cancel-with-refund', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    restore = silenceConsoleError();
    authOverride = { email: 'admin@test.com', convex: mockConvex };
    mockConvex.query.mockResolvedValue({ email: 'admin@test.com', isAdmin: true });
    mockCancelWithRefund.mockResolvedValue({ refundId: 're_1', stripeSubscriptionCanceled: true });
  });

  afterEach(() => restore());

  it('refunds, cancels in Stripe and revokes for an admin', async () => {
    const response = await POST(makeReq({ subscriptionId: 'sub_row_1' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, refundId: 're_1', stripeSubscriptionCanceled: true });
    expect(mockCancelWithRefund).toHaveBeenCalledWith(mockConvex, expect.anything(), 'sub_row_1', {});
  });

  it('passes a partial amount, the notice date and a note on to the refund', async () => {
    const response = await POST(
      makeReq({ subscriptionId: 'sub_row_1', amountCents: 9_000, noticeAt: 1_700_000_000_000, note: 'email' }),
    );

    expect(response.status).toBe(200);
    expect(mockCancelWithRefund).toHaveBeenCalledWith(mockConvex, expect.anything(), 'sub_row_1', {
      amountCents: 9_000,
      noticeAt: 1_700_000_000_000,
      note: 'email',
    });
  });

  it('rejects a negative or fractional amount', async () => {
    for (const amountCents of [-1, 10.5]) {
      const response = await POST(makeReq({ subscriptionId: 'sub_row_1', amountCents }));
      expect(response.status).toBe(400);
    }
    expect(mockCancelWithRefund).not.toHaveBeenCalled();
  });

  it('rejects anonymous callers', async () => {
    authOverride = null;
    const response = await POST(makeReq({ subscriptionId: 'sub_row_1' }));
    expect(response.status).toBe(401);
    expect(mockCancelWithRefund).not.toHaveBeenCalled();
  });

  it('rejects signed-in non-admins', async () => {
    mockConvex.query.mockResolvedValue({ email: 'user@test.com', isAdmin: false });
    const response = await POST(makeReq({ subscriptionId: 'sub_row_1' }));
    expect(response.status).toBe(403);
    expect(mockCancelWithRefund).not.toHaveBeenCalled();
  });

  it('rejects a body without a subscription id', async () => {
    const response = await POST(makeReq({}));
    expect(response.status).toBe(400);
    expect(mockCancelWithRefund).not.toHaveBeenCalled();
  });

  it('reports a refund failure without revealing internals', async () => {
    mockCancelWithRefund.mockRejectedValue(new Error('Refund window expired. Subscription created 50h ago'));
    const response = await POST(makeReq({ subscriptionId: 'sub_row_1' }));
    expect(response.status).toBe(500);
    expect((await response.json()).success).toBe(false);
  });
});
