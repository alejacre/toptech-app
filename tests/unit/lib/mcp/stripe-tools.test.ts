// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

const mocks = vi.hoisted(() => ({
  callInternalMutation: vi.fn(),
  getRequestContext: vi.fn(),
  createCoupon: vi.fn(),
  retrieveCoupon: vi.fn(),
  retrievePrice: vi.fn(),
  createPromotionCode: vi.fn(),
}));

vi.mock('@/lib/oauth/server', () => ({ callInternalMutation: mocks.callInternalMutation }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: mocks.getRequestContext }));
vi.mock('../../../../convex/_generated/api', () => ({
  internal: { mcpAudit: { record: 'mcpAudit:record', markError: 'mcpAudit:markError' } },
}));
vi.mock('@/lib/mcp/stripe-client', () => ({
  getStripeClient: () => ({
    coupons: { create: mocks.createCoupon, retrieve: mocks.retrieveCoupon },
    prices: { retrieve: mocks.retrievePrice },
    promotionCodes: { create: mocks.createPromotionCode },
  }),
}));

import { registerStripeTools } from '@/lib/mcp/tools/stripe';

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

function tool(name: string): Handler {
  const handlers = new Map<string, Handler>();
  registerStripeTools({
    registerTool: (toolName: string, _config: unknown, handler: Handler) => handlers.set(toolName, handler),
  } as unknown as McpServer);
  const handler = handlers.get(name);
  if (!handler) throw new Error(`missing tool ${name}`);
  return handler;
}

const NOW = new Date('2026-10-20T12:00:00Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);
const DAY_S = 24 * 60 * 60;

const PRICES: Record<string, { product: string; unit_amount: number; currency: string }> = {
  price_pro: { product: 'prod_pro', unit_amount: 15_000, currency: 'eur' },
  price_elite: { product: 'prod_elite', unit_amount: 50_000, currency: 'eur' },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  process.env.CONVEX_DEPLOY_KEY = 'test-deploy-key';
  process.env.STRIPE_PRICE_PRO_3M_150 = 'price_pro';
  process.env.STRIPE_PRICE_ELITE_3M_500 = 'price_elite';
  mocks.getRequestContext.mockReturnValue({ role: 'admin', userId: 'user_admin' });
  mocks.callInternalMutation.mockResolvedValue('audit_1');
  mocks.retrievePrice.mockImplementation(async (id: string) => PRICES[id]);
  mocks.createCoupon.mockImplementation(async (params: unknown) => ({ id: 'coupon_new', ...(params as object) }));
  mocks.createPromotionCode.mockImplementation(async (params: unknown) => ({ id: 'promo_new', ...(params as object) }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  delete process.env.CONVEX_DEPLOY_KEY;
  delete process.env.STRIPE_PRICE_PRO_3M_150;
  delete process.env.STRIPE_PRICE_ELITE_3M_500;
});

describe('stripe_create_coupon policy', () => {
  it('gives a 100% coupon one use, a 30-day expiry, a single duration and only the named product', async () => {
    const result = await tool('stripe_create_coupon')({ percent_off: 100, plan_codes: ['elite_3m_500'] });

    expect(result.isError).toBeUndefined();
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      expect.objectContaining({
        percent_off: 100,
        duration: 'once',
        max_redemptions: 1,
        redeem_by: NOW_S + 30 * DAY_S,
        applies_to: { products: ['prod_elite'] },
        metadata: expect.objectContaining({ policy: 'coupon-policy-v1', full_discount: 'true' }),
      }),
    );
  });

  it('treats an amount_off that covers the price as a full discount', async () => {
    await tool('stripe_create_coupon')({ amount_off: 15_000, currency: 'eur', plan_codes: ['pro_3m_150'] });

    expect(mocks.createCoupon).toHaveBeenCalledWith(
      expect.objectContaining({ max_redemptions: 1, metadata: expect.objectContaining({ full_discount: 'true' }) }),
    );
  });

  it('refuses a partial coupon without an explicit redemption cap', async () => {
    const result = await tool('stripe_create_coupon')({ percent_off: 20, plan_codes: ['pro_3m_150'] });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/max_redemptions/);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('keeps a configured cap and expiry on a partial coupon', async () => {
    const redeemBy = NOW_S + 10 * DAY_S;
    await tool('stripe_create_coupon')({
      percent_off: 20,
      plan_codes: ['pro_3m_150', 'elite_3m_500'],
      max_redemptions: 50,
      redeem_by: redeemBy,
    });

    expect(mocks.createCoupon).toHaveBeenCalledWith(
      expect.objectContaining({
        max_redemptions: 50,
        redeem_by: redeemBy,
        applies_to: { products: ['prod_pro', 'prod_elite'] },
        metadata: expect.objectContaining({ full_discount: 'false' }),
      }),
    );
  });

  it('refuses a coupon that is not restricted to a plan', async () => {
    const result = await tool('stripe_create_coupon')({ percent_off: 100, plan_codes: [] });

    expect(result.isError).toBe(true);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('refuses a recurring 100% coupon and an expiry in the past', async () => {
    const recurring = await tool('stripe_create_coupon')({
      percent_off: 100,
      plan_codes: ['pro_3m_150'],
      duration: 'forever',
    });
    const past = await tool('stripe_create_coupon')({
      percent_off: 20,
      plan_codes: ['pro_3m_150'],
      max_redemptions: 5,
      redeem_by: NOW_S - 60,
    });

    expect(recurring.isError).toBe(true);
    expect(past.isError).toBe(true);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });
});

describe('stripe_create_promotion_code policy', () => {
  const policyCoupon = (overrides: Record<string, unknown> = {}) => ({
    id: 'coupon_full',
    percent_off: 100,
    redeem_by: NOW_S + 20 * DAY_S,
    applies_to: { products: ['prod_elite'] },
    metadata: { policy: 'coupon-policy-v1', full_discount: 'true' },
    ...overrides,
  });

  it('defaults a 100% code to one use, first-time customers and the coupon expiry when it is sooner', async () => {
    mocks.retrieveCoupon.mockResolvedValue(policyCoupon());

    const result = await tool('stripe_create_promotion_code')({ coupon: 'coupon_full', code: 'ELITEFREE' });

    expect(result.isError).toBeUndefined();
    expect(mocks.createPromotionCode).toHaveBeenCalledWith(
      expect.objectContaining({
        promotion: { type: 'coupon', coupon: 'coupon_full' },
        code: 'ELITEFREE',
        max_redemptions: 1,
        expires_at: NOW_S + 20 * DAY_S,
        restrictions: expect.objectContaining({ first_time_transaction: true }),
      }),
    );
  });

  it('defaults the expiry to 30 days, keeps a longer one inside the coupon and can lock the code to one customer', async () => {
    mocks.retrieveCoupon.mockResolvedValue(policyCoupon({ redeem_by: NOW_S + 90 * DAY_S }));

    await tool('stripe_create_promotion_code')({ coupon: 'coupon_full', customer: 'cus_123' });
    await tool('stripe_create_promotion_code')({ coupon: 'coupon_full', expires_at: NOW_S + 60 * DAY_S });
    await tool('stripe_create_promotion_code')({ coupon: 'coupon_full', expires_at: NOW_S + 120 * DAY_S });

    expect(mocks.createPromotionCode.mock.calls.map(([params]) => params.expires_at)).toEqual([
      NOW_S + 30 * DAY_S,
      NOW_S + 60 * DAY_S,
      NOW_S + 90 * DAY_S,
    ]);
    expect(mocks.createPromotionCode.mock.calls[0][0]).toMatchObject({ customer: 'cus_123' });
  });

  it('refuses a code for a coupon created outside the policy', async () => {
    mocks.retrieveCoupon.mockResolvedValue({ id: 'coupon_legacy', percent_off: 100, metadata: {} });

    const result = await tool('stripe_create_promotion_code')({ coupon: 'coupon_legacy' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/policy/);
    expect(mocks.createPromotionCode).not.toHaveBeenCalled();
  });

  it('refuses a partial code without an explicit redemption cap', async () => {
    mocks.retrieveCoupon.mockResolvedValue(
      policyCoupon({ percent_off: 20, metadata: { policy: 'coupon-policy-v1', full_discount: 'false' } }),
    );

    const result = await tool('stripe_create_promotion_code')({ coupon: 'coupon_full' });

    expect(result.isError).toBe(true);
    expect(mocks.createPromotionCode).not.toHaveBeenCalled();
  });
});
