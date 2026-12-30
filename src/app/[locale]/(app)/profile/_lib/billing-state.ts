import type { api } from '../../../../../../convex/_generated/api';

type BillingProfile = typeof api.billing.getMyBillingProfile._returnType;

export interface BillingState {
  planCode: string;
  billingStatus: string;
  isPremiumActive: boolean;
  showBuyPro: boolean;
  showBuyFollowup: boolean;
  showManage: boolean;
  /** Status to show (the free plan with no subscription history is simply active); null while loading. */
  displayStatus: string | null;
  /** The free plan never ends, so it shows "no end date" instead of a blank. */
  neverExpires: boolean;
}

export function getBillingState(billingProfile: BillingProfile | undefined): BillingState {
  const planCode = billingProfile?.entitlements?.planCode ?? 'free';
  const billingStatus = billingProfile?.entitlements?.status ?? 'none';
  const isActivePlan = billingStatus === 'active' || billingStatus === 'trialing';
  const hasStripeCustomer = !!billingProfile?.stripeCustomerId;
  // The Stripe portal manages a recurring subscription (Follow-up); a one-time Pro (or an old Elite) has none.
  const hasLiveSubscription = (billingProfile?.subscriptions ?? []).some(
    (subscription) =>
      !!subscription.stripeSubscriptionId &&
      (subscription.status === 'active' || subscription.status === 'trialing' || subscription.status === 'past_due'),
  );
  // A talk pass is two hours of tools, not a plan: Pro is still on offer during it.
  const isFree = !isActivePlan || planCode === 'live_pass';
  const isProActive = (planCode === 'pro_3m_150' || planCode === 'pro_monthly_4900') && isActivePlan;
  const isEliteActive = (planCode === 'elite_3m_500' || planCode === 'elite_6m_1500') && isActivePlan;
  const isPremiumActive = isProActive || isEliteActive;
  const isExpiredOrCanceled = billingStatus === 'expired' || billingStatus === 'canceled';
  // Only once the profile has loaded: a lapsed account also starts as free + none.
  const loaded = billingProfile !== undefined;
  const isPlainFree = loaded && planCode === 'free' && billingStatus === 'none';

  return {
    planCode,
    billingStatus,
    isPremiumActive,
    // Pro over an active Follow-up is allowed (higher tier); over Pro or Elite it is not.
    showBuyPro: isFree || (planCode === 'followup_monthly_1999' && isActivePlan),
    showBuyFollowup: isExpiredOrCanceled,
    showManage: hasStripeCustomer && hasLiveSubscription,
    displayStatus: !loaded ? null : isPlainFree ? 'active' : billingStatus,
    neverExpires: isPlainFree,
  };
}

/** `pages.profile.billing.planNames` key for a plan code; the old monthly Pro reads as Pro. */
const PLAN_NAME_KEYS: Record<string, string> = {
  free: 'free',
  pro_monthly_4900: 'pro_3m_150',
  pro_3m_150: 'pro_3m_150',
  elite_3m_500: 'elite_3m_500',
  elite_6m_1500: 'elite_6m_1500',
  followup_monthly_1999: 'followup_monthly_1999',
  live_pass: 'live_pass',
};

export function planNameKey(planCode: string): string | null {
  return PLAN_NAME_KEYS[planCode] ?? null;
}
