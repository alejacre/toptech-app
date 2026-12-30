// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolvePlanCodeFromPriceId, computeOneOffPeriodEnd, parsePlanCode } from '@/lib/billing/resolve-plan-code';

describe('resolvePlanCodeFromPriceId', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.STRIPE_PRICE_PRO_MONTHLY_4900 = 'price_pro_monthly';
    process.env.STRIPE_PRICE_PRO_3M_150 = 'price_pro_3m';
    process.env.STRIPE_PRICE_FOLLOWUP_MONTHLY_1999 = 'price_followup';
    process.env.STRIPE_PRICE_ELITE_6M_1500 = 'price_elite';
    process.env.STRIPE_PRICE_ELITE_3M_500 = 'price_elite_3m';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('resolves each configured price id to the correct plan code', () => {
    expect(resolvePlanCodeFromPriceId('price_pro_monthly')).toBe('pro_monthly_4900');
    expect(resolvePlanCodeFromPriceId('price_pro_3m')).toBe('pro_3m_150');
    expect(resolvePlanCodeFromPriceId('price_followup')).toBe('followup_monthly_1999');
    expect(resolvePlanCodeFromPriceId('price_elite')).toBe('elite_6m_1500');
    expect(resolvePlanCodeFromPriceId('price_elite_3m')).toBe('elite_3m_500');
  });

  it('returns undefined for unknown price ids', () => {
    expect(resolvePlanCodeFromPriceId('price_not_in_env')).toBeUndefined();
  });

  it('returns undefined for null or undefined input', () => {
    expect(resolvePlanCodeFromPriceId(undefined)).toBeUndefined();
    expect(resolvePlanCodeFromPriceId(null)).toBeUndefined();
  });

  it('returns undefined for empty string input', () => {
    expect(resolvePlanCodeFromPriceId('')).toBeUndefined();
  });

  it('returns undefined when the env var for a plan is unset, even if price matches empty string', () => {
    delete process.env.STRIPE_PRICE_PRO_3M_150;
    // Must NOT match "undefined" === undefined or "" === ""
    expect(resolvePlanCodeFromPriceId('')).toBeUndefined();
    expect(resolvePlanCodeFromPriceId('price_pro_3m')).toBeUndefined();
  });
});

describe('computeOneOffPeriodEnd', () => {
  const PAID_AT = 1_760_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;

  it.each([
    ['pro_3m_150', 90],
    ['elite_3m_500', 90],
    ['elite_6m_1500', 180],
  ] as const)('counts %s from the payment time (%i days)', (planCode, days) => {
    expect(computeOneOffPeriodEnd(planCode, PAID_AT)).toBe(PAID_AT + days * DAY);
  });

  it('returns undefined for recurring plans', () => {
    expect(computeOneOffPeriodEnd('pro_monthly_4900', PAID_AT)).toBeUndefined();
    expect(computeOneOffPeriodEnd('followup_monthly_1999', PAID_AT)).toBeUndefined();
  });
});

describe('parsePlanCode', () => {
  it('accepts a plan code the webhook knows', () => {
    expect(parsePlanCode('elite_3m_500')).toBe('elite_3m_500');
  });

  it.each([undefined, '', 'free', 'free_forever', 'basic_monthly_19'])('rejects %j', (value) => {
    expect(parsePlanCode(value)).toBeUndefined();
  });
});
