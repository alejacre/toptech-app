import type { CheckoutCampaign } from '@/lib/billing/checkout-campaign';

/**
 * Opens Stripe checkout for the signed-in user through `/api/billing/checkout`
 * (auth, eligibility, price and promotion-code checks live there). Throws the
 * route's message, or `fallbackError`, when no session URL comes back.
 */
export async function startCheckout(
  planCode: 'pro_3m_150',
  locale: string,
  fallbackError: string,
  campaign: CheckoutCampaign = {},
): Promise<void> {
  const response = await fetch('/api/billing/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ planCode, locale, ...campaign }),
  });

  const data = await response.json();
  if (!response.ok || !data?.data?.url) {
    throw new Error(data?.error ?? fallbackError);
  }

  window.location.assign(data.data.url as string);
}
