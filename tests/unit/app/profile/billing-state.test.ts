// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getBillingState } from '@/app/[locale]/(app)/profile/_lib/billing-state';

type Profile = Parameters<typeof getBillingState>[0];
const profile = (planCode: string, status: string) =>
  ({ entitlements: { planCode, status, remainingByFeature: {} } }) as unknown as Profile;

describe('getBillingState', () => {
  // A lapsed account loads as free + expired; guessing "active" first would flash the wrong status.
  it('claims no status and no end date while the profile is loading', () => {
    const state = getBillingState(undefined);
    expect(state.displayStatus).toBeNull();
    expect(state.neverExpires).toBe(false);
  });

  it('shows the plain free plan as active with no end date once loaded', () => {
    expect(getBillingState(profile('free', 'none'))).toMatchObject({ displayStatus: 'active', neverExpires: true });
  });

  it('keeps the real status of lapsed and paying accounts', () => {
    expect(getBillingState(profile('free', 'expired'))).toMatchObject({
      displayStatus: 'expired',
      neverExpires: false,
    });
    expect(getBillingState(profile('pro_3m_150', 'active'))).toMatchObject({
      displayStatus: 'active',
      neverExpires: false,
    });
  });

  it('offers Pro to an active Follow-up holder (the server allows Pro over Follow-up), but not to Pro or Elite', () => {
    expect(getBillingState(profile('followup_monthly_1999', 'active'))).toMatchObject({ showBuyPro: true });
    expect(getBillingState(profile('pro_3m_150', 'active'))).toMatchObject({ showBuyPro: false });
    expect(getBillingState(profile('elite_3m_500', 'active'))).toMatchObject({ showBuyPro: false });
  });

  it('still offers Pro during a talk pass', () => {
    expect(getBillingState(profile('live_pass', 'active'))).toMatchObject({ showBuyPro: true, isPremiumActive: false });
  });

  it('offers "Gestionar suscripción" only for a live Stripe subscription (Follow-up), not a one-time plan', () => {
    const withSubs = (planCode: string, subscriptions: Record<string, unknown>[]) =>
      ({
        stripeCustomerId: 'cus_1',
        entitlements: { planCode, status: 'active', remainingByFeature: {} },
        subscriptions,
      }) as unknown as Profile;

    expect(
      getBillingState(
        withSubs('pro_3m_150', [{ planCode: 'pro_3m_150', status: 'active', stripeCheckoutSessionId: 'cs_1' }]),
      ).showManage,
    ).toBe(false);
    expect(
      getBillingState(
        withSubs('followup_monthly_1999', [
          { planCode: 'followup_monthly_1999', status: 'active', stripeSubscriptionId: 'sub_1' },
        ]),
      ).showManage,
    ).toBe(true);
    expect(
      getBillingState(
        withSubs('free', [{ planCode: 'followup_monthly_1999', status: 'canceled', stripeSubscriptionId: 'sub_1' }]),
      ).showManage,
    ).toBe(false);
  });
});
