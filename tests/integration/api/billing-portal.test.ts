// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: AnyFn) => handler,
}));

const mockConvex = { query: vi.fn() };
let authOverride: object | null = { email: 'test@test.com', convex: mockConvex };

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

vi.mock('@/lib/server/convex-auth-client', () => ({
  getAuthedConvexClient: vi.fn(),
}));

vi.mock('@/lib/billing/stripe', () => ({
  getStripeClient: vi.fn(),
}));

import { POST } from '@/app/api/billing/portal/route';
import { getStripeClient } from '@/lib/billing/stripe';
import { silenceConsoleError } from './helpers';

const mockStripe = {
  billingPortal: { sessions: { create: vi.fn().mockResolvedValue({ url: 'https://billing.stripe.com/portal_123' }) } },
};

function makeReq(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest('http://localhost:3000/api/billing/portal', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('POST /api/billing/portal', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    restore = silenceConsoleError();
    authOverride = { email: 'test@test.com', convex: mockConvex };
    vi.mocked(getStripeClient).mockReturnValue(mockStripe as never);
  });

  afterEach(() => restore());

  it('returns 401 when not authenticated', async () => {
    authOverride = null;
    const res = await POST(makeReq());
    expect(res.status).toBe(401);
  });

  it('returns 400 when no stripe customer exists', async () => {
    mockConvex.query.mockResolvedValue(null);
    const res = await POST(makeReq());
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('No existe cliente de Stripe');
  });

  it('returns success with portal URL', async () => {
    mockConvex.query.mockResolvedValue({ stripeCustomerId: 'cus_123' });
    const res = await POST(makeReq());
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.data.url).toContain('stripe.com');
  });

  it('defaults locale to es in return_url', async () => {
    mockConvex.query.mockResolvedValue({ stripeCustomerId: 'cus_123' });
    await POST(makeReq());
    const createCall = mockStripe.billingPortal.sessions.create.mock.calls[0]?.[0];
    expect(createCall?.return_url).toContain('/es/');
  });

  it('returns Italian users to the Italian profile', async () => {
    mockConvex.query.mockResolvedValue({ stripeCustomerId: 'cus_123' });
    const res = await POST(makeReq({ locale: 'it' }));
    expect(res.status).toBe(200);
    const createCall = mockStripe.billingPortal.sessions.create.mock.calls[0]?.[0];
    expect(createCall?.return_url).toContain('/it/profile/plan');
  });

  it('returns 500 on stripe error', async () => {
    mockConvex.query.mockResolvedValue({ stripeCustomerId: 'cus_123' });
    mockStripe.billingPortal.sessions.create.mockRejectedValue(new Error('Stripe down'));
    const res = await POST(makeReq());
    expect(res.status).toBe(500);
  });
});
