import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

vi.mock('@/lib/mcp/stripe-client', () => ({ isStripeLiveMode: () => false }));

import {
  ON_SALE_PLAN_CODES,
  PAID_PLAN_CODES,
  PLAN_CATALOGUE,
  PLAN_PRIORITY,
  STRIPE_PLAN_CODES,
  WITHDRAWABLE_PLAN_CODES,
  oneOffPeriodEnd,
  planCodeForPriceId,
  planNameKey,
  planRank,
  planTier,
  stripePriceIdOf,
  type BillingPlanCode,
} from '@/lib/constants/plans';
import { BILLING_PRICES, getStripePriceId, type StripePlanCode } from '@/lib/constants/billing';
import { registerResources } from '@/lib/mcp/resources';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('plan catalogue', () => {
  it('sells Pro and Follow-up; old Elite purchases keep the right of withdrawal', () => {
    expect([...ON_SALE_PLAN_CODES].sort()).toEqual(['followup_monthly_1999', 'pro_3m_150']);
    expect([...WITHDRAWABLE_PLAN_CODES].sort()).toEqual(['elite_3m_500', 'followup_monthly_1999', 'pro_3m_150']);
  });

  it('lets Stripe grant only the plans it has a price for, legacy codes excluded', () => {
    expect([...STRIPE_PLAN_CODES].sort()).toEqual([
      'elite_3m_500',
      'elite_6m_1500',
      'followup_monthly_1999',
      'pro_3m_150',
      'pro_monthly_4900',
    ]);
  });

  it('ranks every paid plan once, Elite first and the legacy codes last', () => {
    expect([...PLAN_PRIORITY].sort()).toEqual([...PAID_PLAN_CODES].sort());
    expect(PLAN_PRIORITY.slice(0, 2)).toEqual(['elite_3m_500', 'elite_6m_1500']);
    expect(PLAN_PRIORITY.slice(-3)).toEqual(['premium_3m_oneoff', 'basic_yearly_180', 'basic_monthly_19']);
  });

  it('gives each tier its rank: Follow-up below Pro below Elite', () => {
    expect(planRank('followup_monthly_1999')).toBeLessThan(planRank('pro_3m_150'));
    expect(planRank('pro_monthly_4900')).toBe(planRank('pro_3m_150'));
    expect(planRank('pro_3m_150')).toBeLessThan(planRank('elite_3m_500'));
    expect(planRank('elite_6m_1500')).toBe(planRank('elite_3m_500'));
    expect(planRank('not_a_plan')).toBe(0);
  });

  it('ends one-off plans after their days and gives recurring ones no fixed end', () => {
    expect(oneOffPeriodEnd('pro_3m_150', 0)).toBe(90 * DAY_MS);
    expect(oneOffPeriodEnd('elite_3m_500', 0)).toBe(90 * DAY_MS);
    expect(oneOffPeriodEnd('elite_6m_1500', 0)).toBe(180 * DAY_MS);
    expect(oneOffPeriodEnd('premium_3m_oneoff', 0)).toBe(90 * DAY_MS);
    expect(oneOffPeriodEnd('followup_monthly_1999', 0)).toBeUndefined();
    expect(oneOffPeriodEnd('live_pass', 0)).toBeUndefined();
  });

  it('maps a Stripe price id back to its plan and nothing else', () => {
    const env = { STRIPE_PRICE_ELITE_3M_500: 'price_elite', STRIPE_PRICE_PRO_3M_150: 'price_pro' };
    expect(planCodeForPriceId('price_elite', env)).toBe('elite_3m_500');
    expect(planCodeForPriceId('price_other', env)).toBeUndefined();
    expect(planCodeForPriceId(undefined, env)).toBeUndefined();
    expect(stripePriceIdOf('followup_monthly_1999', env)).toBeUndefined();
  });

  it('names and tiers every plan a user can see, live_pass included', () => {
    expect(planNameKey('live_pass')).toBe('live_pass');
    expect(planNameKey('basic_monthly_19')).toBeNull();
    expect(planTier('premium_3m_oneoff')).toBe('pro');
    expect(planTier('basic_yearly_180')).toBe('followup');
    expect(planTier('unknown')).toBeNull();
  });
});

/**
 * Frozen modules still keep their own copy of catalogue facts until their
 * branches adopt `src/lib/constants/plans.ts`. These fail as soon as a copy
 * disagrees, so the copies cannot drift further.
 */
describe('frozen copies agree with the catalogue', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('src/lib/constants/billing.ts: prices and Stripe price ids', () => {
    expect(BILLING_PRICES.proOneOffEur * 100).toBe(PLAN_CATALOGUE.pro_3m_150.listPriceCents);
    expect(Math.round(BILLING_PRICES.followupMonthlyEur * 100)).toBe(
      PLAN_CATALOGUE.followup_monthly_1999.listPriceCents,
    );
    for (const code of STRIPE_PLAN_CODES) {
      const env = PLAN_CATALOGUE[code].stripePriceEnv;
      vi.stubEnv(env, `price_${code}`);
      expect(getStripePriceId(code as StripePlanCode)).toBe(`price_${code}`);
    }
    // Type-level: tsc fails when the frozen StripePlanCode union misses a catalogue code.
    const stripeCodes: StripePlanCode[] = [...STRIPE_PLAN_CODES];
    expect(stripeCodes).toEqual([...STRIPE_PLAN_CODES]);
  });
});

describe('MCP billing-plans resource', () => {
  function readPlans() {
    type Handler = (uri: URL) => { contents: { text: string }[] };
    const handlers = new Map<string, Handler>();
    registerResources(
      {
        registerResource: (name: string, _u: string, _m: unknown, h: Handler) => handlers.set(name, h),
      } as never as McpServer,
      'admin',
    );
    return JSON.parse(handlers.get('billing-plans')!(new URL('toptech://billing/plans')).contents[0].text);
  }

  it('lists every plan a holder can have with its model tier, window and limits', () => {
    const plans = readPlans();
    expect(plans.free).toMatchObject({ modelTier: 'haiku', window: 'lifetime' });
    expect(plans.followup_monthly_1999).toMatchObject({ modelTier: 'haiku', window: 'monthly' });
    expect(plans.pro_3m_150).toMatchObject({ modelTier: 'sonnet', window: '90-day' });
    expect(plans.elite_6m_1500).toMatchObject({ modelTier: 'sonnet', window: '180-day', note: expect.any(String) });
    expect(plans.live_pass).toMatchObject({ modelTier: 'sonnet', note: expect.stringContaining('timed licence') });
    for (const code of ['free', 'live_pass', ...STRIPE_PLAN_CODES] as BillingPlanCode[]) {
      expect(plans[code].perFeatureLimits, code).toEqual(PLAN_CATALOGUE[code].limits);
    }
    expect(plans.pro_3m_150.note).toBeUndefined();
  });

  it('names the legacy codes apart, and the account overrides as the server applies them', () => {
    const plans = readPlans();
    expect([...plans.legacy.codes].sort()).toEqual(['basic_monthly_19', 'basic_yearly_180', 'premium_3m_oneoff']);
    expect(plans.premium_3m_oneoff).toBeUndefined();
    expect(plans.overrides.isTester).toMatch(/unlimited.*Elite/);
    expect(plans.overrides.userLimits).toMatch(/ignored for admin, active tester and allowlisted/);
  });
});
