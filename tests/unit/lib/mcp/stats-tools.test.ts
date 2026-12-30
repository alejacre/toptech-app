import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getStripeClient: vi.fn(),
  retrievePromotionCode: vi.fn(),
}));

vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    admin: {
      getDetailedStats: 'admin:getDetailedStats',
      getAnalytics: 'admin:getAnalytics',
      getCouponAcquisitionStats: 'admin:getCouponAcquisitionStats',
      getAsrStats: 'admin:getAsrStats',
    },
    acquisition: { getStats: 'acquisition:getStats' },
    featureEvents: { getFunnelStats: 'featureEvents:getFunnelStats' },
    funnelCounts: { getConversionFunnel: 'funnelCounts:getConversionFunnel' },
    errorLogs: { getStats: 'errorLogs:getStats' },
    feedback: { getStats: 'feedback:getStats' },
    newsletter: { getStats: 'newsletter:getStats' },
    newsletterEditions: { getStats: 'newsletterEditions:getStats' },
  },
}));

vi.mock('@/lib/mcp/convex-client', () => ({
  getConvexAdminClient: () => ({ query: mocks.query }),
}));

vi.mock('@/lib/mcp/stripe-client', () => ({
  getStripeClient: mocks.getStripeClient,
}));

import { registerStatsTools } from '@/lib/mcp/tools/stats';

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

function collectTools(): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const stub = {
    registerTool: (name: string, _config: unknown, handler: Handler) => handlers.set(name, handler),
  } as unknown as McpServer;
  registerStatsTools(stub);
  return handlers;
}

const baseStats = {
  period: { days: 7, startAt: 100, endAt: 200 },
  newUsers: { total: 2, withCoupon: 1, withoutCoupon: 1, couponSharePct: 50 },
  checkouts: { linkedToNewUsers: 1, discounted: 1, malformedEvents: 0 },
  daily: [{ date: '2026-07-28', total: 2, withCoupon: 1, withoutCoupon: 1 }],
  coupons: [
    {
      promotionCodeId: 'promo_123',
      couponId: undefined,
      uniqueUsers: 1,
      redemptions: 1,
      amountDiscount: 15000,
      currency: 'eur',
    },
  ],
};

beforeEach(() => {
  mocks.query.mockReset();
  mocks.getStripeClient.mockReset();
  mocks.retrievePromotionCode.mockReset();
  mocks.query.mockResolvedValue(baseStats);
  mocks.getStripeClient.mockReturnValue({
    promotionCodes: { retrieve: mocks.retrievePromotionCode },
  });
});

describe('stats_funnel', () => {
  it('returns the per-feature funnel and the consent-free conversion funnel for the same window', async () => {
    const features = [{ feature: 'cvRoast', started: 3, completed: 2, errors: 0, conversionRate: 67 }];
    const conversion = {
      days: 14,
      totals: { signup_completed: 5, pricing_viewed: 10, checkout_started: 4, purchase_completed: 1 },
      rates: { pricingToCheckoutPct: 40, checkoutToPurchasePct: 25 },
      daily: [],
    };
    mocks.query.mockImplementation(async (ref: string) =>
      ref === 'featureEvents:getFunnelStats' ? features : conversion,
    );

    const result = await collectTools().get('stats_funnel')!({ days: 14 });

    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual({ features, conversion });
    expect(mocks.query).toHaveBeenCalledWith('featureEvents:getFunnelStats', { days: 14 });
    expect(mocks.query).toHaveBeenCalledWith('funnelCounts:getConversionFunnel', { days: 14 });
  });
});

describe('stats_coupon_acquisition', () => {
  it('reports a null coupon when Stripe returns it unexpanded', async () => {
    mocks.retrievePromotionCode.mockResolvedValue({
      id: 'promo_123',
      code: 'PRO3M-ABC123',
      active: true,
      promotion: { type: 'coupon', coupon: 'coupon_123' },
    });

    const result = await collectTools().get('stats_coupon_acquisition')!({ days: 7 });
    const body = JSON.parse(result.content[0].text);

    expect(result.isError).not.toBe(true);
    expect(body.coupons[0].promotionCode).toEqual({ code: 'PRO3M-ABC123', active: true, coupon: null });
    expect(body.stripeLookupFailures).toBe(0);
  });

  it('enriches promotion ids with the customer-facing Stripe code', async () => {
    // API version 2026-08-26.dahlia nests the coupon under `promotion`.
    mocks.retrievePromotionCode.mockResolvedValue({
      id: 'promo_123',
      code: 'PRO3M-ABC123',
      active: false,
      promotion: {
        type: 'coupon',
        coupon: {
          id: 'coupon_123',
          name: 'Pro 3M Gift 100%',
          percent_off: 100,
          amount_off: null,
          currency: null,
        },
      },
    });

    const result = await collectTools().get('stats_coupon_acquisition')!({ days: 7 });
    const body = JSON.parse(result.content[0].text);

    expect(result.isError).not.toBe(true);
    expect(mocks.query).toHaveBeenCalledWith('admin:getCouponAcquisitionStats', { days: 7 });
    expect(body.coupons[0].promotionCode).toEqual({
      code: 'PRO3M-ABC123',
      active: false,
      coupon: {
        id: 'coupon_123',
        name: 'Pro 3M Gift 100%',
        percentOff: 100,
        amountOff: null,
        currency: null,
      },
    });
    expect(body.stripeLookupFailures).toBe(0);
    // The coupon must be requested expanded, or Stripe returns a bare id.
    expect(mocks.retrievePromotionCode).toHaveBeenCalledWith('promo_123', { expand: ['promotion.coupon'] });
  });

  it('returns Convex statistics when Stripe code lookup fails', async () => {
    mocks.retrievePromotionCode.mockRejectedValue(new Error('Stripe unavailable'));

    const result = await collectTools().get('stats_coupon_acquisition')!({});
    const body = JSON.parse(result.content[0].text);

    expect(result.isError).not.toBe(true);
    expect(body.newUsers).toEqual(baseStats.newUsers);
    expect(body.coupons[0].promotionCode).toBeNull();
    expect(body.stripeLookupFailures).toBe(1);
  });

  it('skips Stripe entirely when no promotion ids were used', async () => {
    mocks.query.mockResolvedValue({ ...baseStats, coupons: [] });

    const result = await collectTools().get('stats_coupon_acquisition')!({ days: 7 });
    const body = JSON.parse(result.content[0].text);

    expect(body.coupons).toEqual([]);
    expect(body.stripeLookupFailures).toBe(0);
    expect(mocks.getStripeClient).not.toHaveBeenCalled();
  });
});

describe('stats_acquisition', () => {
  it('returns the per-campaign Convex aggregate for the requested window', async () => {
    const stats = {
      period: { days: 14, startAt: 100, endAt: 200 },
      totals: { signups: 3, tagged: 1, attributed: 2, onboarded: 1, paid: 1 },
      campaigns: [{ source: 'linkedin', medium: 'post', campaign: 'oct', signups: 2, onboarded: 1, paid: 1 }],
    };
    mocks.query.mockResolvedValue(stats);

    const result = await collectTools().get('stats_acquisition')!({ days: 14 });

    expect(mocks.query).toHaveBeenCalledWith('acquisition:getStats', { days: 14 });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual(stats);
  });

  it('tells campaign links apart from any known origin and names the unknown one', () => {
    const configs = new Map<string, { description: string }>();
    registerStatsTools({
      registerTool: (name: string, config: never) => configs.set(name, config),
    } as unknown as McpServer);
    const description = configs.get('stats_acquisition')!.description;
    expect(description).toMatch(/totals\.tagged/);
    expect(description).toMatch(/totals\.attributed/);
    expect(description).toMatch(/unknown origin/i);
  });

  it.each(['stats_acquisition', 'stats_coupon_acquisition'])('says when %s counts are partial', (name) => {
    const configs = new Map<string, { description: string }>();
    registerStatsTools({
      registerTool: (tool: string, config: never) => configs.set(tool, config),
    } as unknown as McpServer);
    expect(configs.get(name)!.description).toMatch(/truncated: true/);
  });

  it('passes the coupon stats truncated flag through', async () => {
    mocks.query.mockResolvedValue({ ...baseStats, coupons: [], truncated: true });

    const result = await collectTools().get('stats_coupon_acquisition')!({});

    expect(JSON.parse(result.content[0].text).truncated).toBe(true);
  });
});

describe('create_campaign_link', () => {
  beforeEach(() => {
    // Both landing-page launch flags on, unless a test turns one off.
    vi.stubEnv('NEXT_PUBLIC_OFFER_ENABLED', 'true');
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'true');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const pathSchema = () => {
    const configs = new Map<string, { inputSchema: { path: { safeParse: (v: unknown) => { success: boolean } } } }>();
    registerStatsTools({
      registerTool: (name: string, config: never) => configs.set(name, config),
    } as unknown as McpServer);
    return configs.get('create_campaign_link')!.inputSchema.path;
  };

  it('accepts only the landing pages whose launch flag is on, never the retired offer', () => {
    expect(pathSchema().safeParse('/diagnostico').success).toBe(true);
    expect(pathSchema().safeParse('/oferta').success).toBe(false);

    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'false');
    const schema = pathSchema();
    expect(schema.safeParse('/diagnostico').success).toBe(false);
    expect(schema.safeParse('/pricing').success).toBe(true);
  });

  it('refuses a disabled page even past the schema', async () => {
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'false');
    const result = await collectTools().get('create_campaign_link')!({
      source: 'linkedin',
      medium: 'social',
      campaign: 'post1',
      path: '/diagnostico',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/page/);
  });

  it('refuses an email address as a label, which the site strips from links', async () => {
    const result = await collectTools().get('create_campaign_link')!({
      source: 'linkedin',
      medium: 'social',
      campaign: 'ana@example.com',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/email address cannot be a label/);
  });

  it('returns the tagged link the admin link builder makes, without calling Convex', async () => {
    const result = await collectTools().get('create_campaign_link')!({
      source: 'LinkedIn',
      medium: 'social',
      campaign: 'Post 1',
      path: '/diagnostico',
    });

    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual({
      url: 'https://www.toptech.es/diagnostico?utm_source=linkedin&utm_medium=social&utm_campaign=post-1',
    });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('defaults to the home page', async () => {
    const result = await collectTools().get('create_campaign_link')!({ source: 'a', medium: 'b', campaign: 'c' });
    expect(JSON.parse(result.content[0].text).url).toBe(
      'https://www.toptech.es/?utm_source=a&utm_medium=b&utm_campaign=c',
    );
  });

  it('documents that labels over 100 characters are rejected', () => {
    const configs = new Map<string, { description: string }>();
    registerStatsTools({
      registerTool: (name: string, config: never) => configs.set(name, config),
    } as unknown as McpServer);
    expect(configs.get('create_campaign_link')!.description).toMatch(/over 100 characters are rejected/);
  });

  it('caps each label at the 100 characters a stored touch keeps', () => {
    const configs = new Map<
      string,
      { inputSchema: Record<string, { safeParse: (v: unknown) => { success: boolean } }> }
    >();
    registerStatsTools({
      registerTool: (name: string, config: never) => configs.set(name, config),
    } as unknown as McpServer);
    const schema = configs.get('create_campaign_link')!.inputSchema;

    for (const field of ['source', 'medium', 'campaign']) {
      expect(schema[field].safeParse('x'.repeat(100)).success).toBe(true);
      expect(schema[field].safeParse('x'.repeat(101)).success).toBe(false);
    }
  });

  it('infers the medium from a known source when it is left out', async () => {
    const tool = collectTools().get('create_campaign_link')!;
    const result = await tool({ source: 'WhatsApp', campaign: 'nov' });
    expect(JSON.parse(result.content[0].text).url).toBe(
      'https://www.toptech.es/?utm_source=whatsapp&utm_medium=dm&utm_campaign=nov',
    );
    const newsletter = await tool({ source: 'newsletter', campaign: 'nov' });
    expect(JSON.parse(newsletter.content[0].text).url).toContain('utm_medium=email');
  });

  it('keeps an explicit medium over the inferred one', async () => {
    const result = await collectTools().get('create_campaign_link')!({
      source: 'instagram',
      medium: 'paid',
      campaign: 'reel',
    });
    expect(JSON.parse(result.content[0].text).url).toContain('utm_medium=paid');
  });

  it('asks for the medium of a source it cannot infer', async () => {
    const result = await collectTools().get('create_campaign_link')!({ source: 'tiktok', campaign: 'nov' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/medium/);
  });

  it('fails when a label is blank after normalization', async () => {
    const result = await collectTools().get('create_campaign_link')!({ source: 'a', medium: 'b', campaign: '   ' });
    expect(result.isError).toBe(true);
  });
});
