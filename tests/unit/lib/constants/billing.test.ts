// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { getStripePriceId } from '@/lib/constants/billing';

describe('getStripePriceId', () => {
  beforeEach(() => {
    process.env.STRIPE_PRICE_PRO_3M_150 = 'price_pro_test';
    process.env.STRIPE_PRICE_FOLLOWUP_MONTHLY_1999 = 'price_followup_test';
    process.env.STRIPE_PRICE_ELITE_6M_1500 = 'price_elite_test';
    process.env.STRIPE_PRICE_ELITE_3M_500 = 'price_elite_3m_test';
  });

  it('should return price ID for elite_3m_500', () => {
    expect(getStripePriceId('elite_3m_500')).toBe('price_elite_3m_test');
  });

  it('should return price ID for pro_3m_150', () => {
    expect(getStripePriceId('pro_3m_150')).toBe('price_pro_test');
  });

  it('should return price ID for followup_monthly_1999', () => {
    expect(getStripePriceId('followup_monthly_1999')).toBe('price_followup_test');
  });

  it('should return price ID for elite_6m_1500', () => {
    expect(getStripePriceId('elite_6m_1500')).toBe('price_elite_test');
  });

  it('should throw when env var is missing', () => {
    delete process.env.STRIPE_PRICE_PRO_3M_150;
    expect(() => getStripePriceId('pro_3m_150')).toThrow('Missing Stripe price ID');
  });
});
