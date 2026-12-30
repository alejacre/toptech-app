// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ConvexError } from 'convex/values';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: AnyFn) => handler,
}));

const mockConvex = { query: vi.fn(), mutation: vi.fn() };
let authOverride: object | null = { email: 'ana@example.com', convex: mockConvex };

vi.mock('@/lib/api/with-auth', () => ({
  withAuth: (handler: AnyFn) => (req: Request) => {
    if (!authOverride) {
      return new Response(JSON.stringify({ success: false }), { status: 401 });
    }
    return handler(req, authOverride);
  },
}));

vi.mock('@/lib/billing/stripe', () => ({
  getStripeClient: vi.fn(),
}));

import { POST } from '@/app/api/account/delete/route';
import { getStripeClient } from '@/lib/billing/stripe';
import { makeJsonRequest, silenceConsoleError } from './helpers';

const cancel = vi.fn();
const retrieve = vi.fn();

const makeReq = (body: unknown) => makeJsonRequest('http://localhost:3000/api/account/delete', body);

describe('POST /api/account/delete', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    restore = silenceConsoleError();
    authOverride = { email: 'ana@example.com', convex: mockConvex };
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'bridge';
    vi.mocked(getStripeClient).mockReturnValue({ subscriptions: { cancel, retrieve } } as never);
    retrieve.mockReset().mockResolvedValue({ id: 'sub_1', status: 'active' });
    mockConvex.mutation.mockResolvedValue({ scheduled: true });
  });

  afterEach(() => {
    restore();
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('returns 401 when not signed in', async () => {
    authOverride = null;
    expect((await POST(makeReq({ confirmation: 'ELIMINAR' }))).status).toBe(401);
  });

  it('rejects a missing confirmation without touching Stripe or Convex', async () => {
    const res = await POST(makeReq({}));
    expect(res.status).toBe(400);
    expect(cancel).not.toHaveBeenCalled();
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it('cancels live subscriptions before deleting the account', async () => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: ['sub_1'] });
    cancel.mockResolvedValue({ id: 'sub_1', status: 'canceled' });

    const res = await POST(makeReq({ confirmation: 'ana@example.com' }));

    expect(res.status).toBe(200);
    expect(cancel).toHaveBeenCalledWith('sub_1');
    expect(mockConvex.mutation).toHaveBeenCalledWith(expect.anything(), {
      bridgeSecret: 'bridge',
      confirmation: 'ana@example.com',
    });
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(mockConvex.mutation.mock.invocationCallOrder[0]);
  });

  it('does not need Stripe when nothing recurring is live', async () => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: [] });
    vi.mocked(getStripeClient).mockImplementation(() => {
      throw new Error('STRIPE_SECRET_KEY is not set');
    });

    const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

    expect(res.status).toBe(200);
    expect(mockConvex.mutation).toHaveBeenCalled();
  });

  it('treats an already-deleted Stripe subscription as cancelled', async () => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: ['sub_gone'] });
    cancel.mockRejectedValue(Object.assign(new Error('No such subscription'), { code: 'resource_missing' }));

    const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

    expect(res.status).toBe(200);
    expect(mockConvex.mutation).toHaveBeenCalled();
  });

  // Any other cancel error counts as ended only when Stripe confirms it; an
  // account erased while Stripe keeps charging cannot be undone.
  const failCancel = () => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: ['sub_1'] });
    cancel.mockRejectedValue(Object.assign(new Error('Stripe API error'), { code: 'api_error' }));
  };

  it.each([
    ['while Stripe still reports it active', () => retrieve.mockResolvedValue({ id: 'sub_1', status: 'active' })],
    ['when Stripe cannot confirm its state', () => retrieve.mockRejectedValue(new Error('Stripe is down'))],
  ] as const)('after a failed Stripe cancel, keeps the account %s', async (_label, stubRetrieve) => {
    failCancel();
    stubRetrieve();

    const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

    expect(retrieve).toHaveBeenCalledWith('sub_1');
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe('ACCOUNT_DELETE_BILLING_UNAVAILABLE');
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });

  it.each(['canceled', 'incomplete_expired'] as const)(
    'after a failed Stripe cancel, deletes when Stripe reports it %s',
    async (status) => {
      failCancel();
      retrieve.mockResolvedValue({ id: 'sub_1', status });

      const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

      expect(retrieve).toHaveBeenCalledWith('sub_1');
      expect(res.status).toBe(200);
      expect(mockConvex.mutation).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['ACCOUNT_DELETE_CONFIRMATION_MISMATCH', 400],
    ['ACCOUNT_DELETE_ORGANIZATION_OWNER', 409],
  ] as const)('maps the Convex %s refusal to %i', async (code, expectedStatus) => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: [] });
    mockConvex.mutation.mockRejectedValue(new ConvexError({ code }));

    const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

    expect(res.status).toBe(expectedStatus);
    expect(await res.json()).toEqual({ success: false, code });
  });

  it('returns a generic 500 when Convex fails to delete the account', async () => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: [] });
    mockConvex.mutation.mockRejectedValue(new Error('Convex unavailable'));

    const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, code: 'ACCOUNT_DELETE_FAILED' });
  });

  it('returns 409 for an organization owner before cancelling anything', async () => {
    mockConvex.query.mockResolvedValue({
      blockers: ['ACCOUNT_DELETE_ORGANIZATION_OWNER'],
      ownedOrganizations: ['Escuela Norte'],
      liveSubscriptionIds: ['sub_1'],
    });

    const res = await POST(makeReq({ confirmation: 'ELIMINAR' }));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: 'ACCOUNT_DELETE_ORGANIZATION_OWNER',
      organizations: ['Escuela Norte'],
    });
    expect(cancel).not.toHaveBeenCalled();
  });

  it('rejects a wrong confirmation before Stripe or Convex', async () => {
    mockConvex.query.mockResolvedValue({ blockers: [], ownedOrganizations: [], liveSubscriptionIds: ['sub_1'] });

    const res = await POST(makeReq({ confirmation: 'otra@example.com' }));

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('ACCOUNT_DELETE_CONFIRMATION_MISMATCH');
    expect(cancel).not.toHaveBeenCalled();
    expect(mockConvex.mutation).not.toHaveBeenCalled();
  });
});
