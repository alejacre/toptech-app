// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { BILLING_PRICES, FREE_PLAN_COPY_VALUES, PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';
import { FREE_PLAN_PER_FEATURE_LIMITS } from '@/lib/constants/plan-limits';

/**
 * The landing hero, the pricing cards and the profile all read their euro
 * amounts from BILLING_PRICES, so these values must match the Stripe prices
 * on sale (Pro 150 € / 3 months, Follow-up 19,99 € / month). Elite and the
 * extra coaching session were retired on 24/11/2026.
 */
describe('BILLING_PRICES', () => {
  it('matches the plans on sale', () => {
    expect(BILLING_PRICES.proOneOffEur).toBe(150);
    expect(BILLING_PRICES.followupMonthlyEur).toBe(19.99);
  });

  it('no longer exposes the retired Elite and coaching-session prices', () => {
    expect(BILLING_PRICES).not.toHaveProperty('eliteOneOffEur');
    expect(BILLING_PRICES).not.toHaveProperty('coachingSessionEur');
  });

  it('no longer exposes the retired monthly Pro price', () => {
    expect(BILLING_PRICES).not.toHaveProperty('proMonthlyEur');
  });
});

/**
 * What the pricing cards, the profile and the paywall promise per plan.
 * `mockInterview` is minutes of voice interview, every other key is uses.
 */
describe('PLAN_LIMITS_DISPLAY', () => {
  it('shows the limits of each plan', () => {
    expect(PLAN_LIMITS_DISPLAY).toStrictEqual({
      free: { cvRoast: 1, salary: 1, linkedin: 1, mockInterview: 3, coverLetter: 0, resumeBuilder: 3 },
      followup: { cvRoast: 5, salary: 10, linkedin: 5, mockInterview: 20, coverLetter: 10, resumeBuilder: 30 },
      proMonthly: { cvRoast: 8, salary: 8, linkedin: 8, mockInterview: 20, coverLetter: 8, resumeBuilder: 60 },
      pro: { cvRoast: 24, salary: 24, linkedin: 24, mockInterview: 120, coverLetter: 24, resumeBuilder: 150 },
      elite: { cvRoast: 60, salary: 90, linkedin: 45, mockInterview: 300, coverLetter: 90, resumeBuilder: 250 },
    });
  });
});

/**
 * The landing hero, the pricing cards, the app shell, the paywall and the offer
 * page import this module in the browser. convex/lib/billingHelpers.ts is the
 * Convex entitlement module (database reads, plan resolution), so loading it
 * from here would ship it in every one of those client bundles.
 */
describe('client bundle boundary', () => {
  it('loads without evaluating the Convex billing module', async () => {
    vi.resetModules();
    vi.doMock('../../../convex/lib/billingHelpers', () => {
      throw new Error('convex/lib/billingHelpers is Convex server code; client modules must not load it');
    });
    try {
      await expect(import('@/lib/constants/billing')).resolves.toHaveProperty('PLAN_LIMITS_DISPLAY');
    } finally {
      vi.doUnmock('../../../convex/lib/billingHelpers');
    }
  });
});

describe('FREE_PLAN_COPY_VALUES', () => {
  it('quotes one number for the three tools the copy names together', () => {
    // "{uses} of CV Roast, Salary Radar and Brand Boost": split the sentence if these ever differ.
    const { cvRoast, salary, linkedin } = FREE_PLAN_PER_FEATURE_LIMITS;
    expect(new Set([cvRoast, salary, linkedin]).size).toBe(1);
    expect(FREE_PLAN_COPY_VALUES).toEqual({ uses: cvRoast, assists: 3, voiceMinutes: 3 });
  });
});
