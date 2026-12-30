import { routing, type Locale } from '@/i18n/routing';
import { normalizePromoCode } from '@/lib/billing/promotion-code';
import { UTM_KEYS } from '@/lib/career-diagnostic/origin';

/**
 * What a campaign link carries into checkout: only its promotion code. Its
 * utm_* stay in our own URLs (for the consented first touch, #305): campaign
 * labels never reach Stripe.
 */
export interface CheckoutCampaign {
  promoCode?: string;
}

const UTM_KEY_SET: ReadonlySet<string> = new Set(UTM_KEYS);

/**
 * Longest utm_* value carried through login or sign-up in our own URLs. The
 * attribution keeps 100 characters; anything longer is cut here so a pasted
 * link never makes the URL fail.
 */
export const UTM_VALUE_MAX_LENGTH = 200;

/**
 * `promo` and the known utm_* parameters of a page URL, in the order they
 * came, so they survive login or sign-up. Only the code goes on to checkout,
 * where the server checks it against Stripe.
 */
export function pickCampaignParams(params: URLSearchParams): [string, string][] {
  return [...params.entries()]
    .filter(([key, value]) => UTM_KEY_SET.has(key) || (key === 'promo' && normalizePromoCode(value) !== undefined))
    .map(([key, value]) => [key, key === 'promo' ? value : value.slice(0, UTM_VALUE_MAX_LENGTH)]);
}

/** The checkout body field of a link: its promotion code, never its utm_*. */
export function campaignFromParams(params: URLSearchParams): CheckoutCampaign {
  const promoCode = normalizePromoCode(params.get('promo'));
  return promoCode ? { promoCode } : {};
}

function pricingPath(locale: Locale): string {
  return locale === routing.defaultLocale ? '/pricing' : `/${locale}/pricing`;
}

/**
 * Locale-prefixed pricing URL that resumes a paid checkout after sign-up or
 * login. `checkout=1` tells the page to start Stripe checkout on its own once
 * the user is back and their entitlements are known; the campaign parameters
 * ride along.
 */
export function checkoutResumePath(locale: Locale, planId: 'pro', campaign: [string, string][] = []): string {
  const query = new URLSearchParams([['plan', planId], ['checkout', '1'], ...campaign]);
  return `${pricingPath(locale)}?${query.toString()}`;
}

const PRICING_PATHS: ReadonlySet<string> = new Set(routing.locales.map(pricingPath));

/** True when a sign-up or login redirect is the way back to a paid checkout (see `checkoutResumePath`). */
export function isCheckoutResumeRedirect(redirect: string): boolean {
  const url = new URL(redirect, 'https://x.invalid');
  // `/es/pricing` and `/pricing/` reach the same page as `/pricing`.
  const prefix = `/${routing.defaultLocale}`;
  let path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === prefix || path.startsWith(`${prefix}/`)) path = path.slice(prefix.length) || '/';
  return PRICING_PATHS.has(path) && url.searchParams.get('checkout') === '1';
}
