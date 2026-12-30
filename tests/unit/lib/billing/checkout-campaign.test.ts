// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  campaignFromParams,
  checkoutResumePath,
  isCheckoutResumeRedirect,
  pickCampaignParams,
  UTM_VALUE_MAX_LENGTH,
} from '@/lib/billing/checkout-campaign';

describe('pickCampaignParams', () => {
  it('keeps the known utm_* params and a well-formed promo code, in order', () => {
    const params = new URLSearchParams(
      'utm_source=newsletter&promo=CYBER99&email=a@b.c&checkout=1&utm_campaign=bf2026&utm_other=x',
    );
    expect(pickCampaignParams(params)).toEqual([
      ['utm_source', 'newsletter'],
      ['promo', 'CYBER99'],
      ['utm_campaign', 'bf2026'],
    ]);
  });

  it('drops a promo value that is not a code', () => {
    expect(pickCampaignParams(new URLSearchParams('promo=<script>'))).toEqual([]);
    expect(pickCampaignParams(new URLSearchParams(`promo=${'A'.repeat(41)}`))).toEqual([]);
  });
});

describe('campaignFromParams', () => {
  it('sends only the promotion code to checkout, never the utm_* (they stay in our URLs)', () => {
    expect(campaignFromParams(new URLSearchParams('promo=CYBER99&utm_source=email&utm_medium=newsletter'))).toEqual({
      promoCode: 'CYBER99',
    });
    expect(campaignFromParams(new URLSearchParams('utm_source=email'))).toEqual({});
  });

  it('sends nothing extra for a plain pricing visit', () => {
    expect(campaignFromParams(new URLSearchParams('plan=pro&checkout=1'))).toEqual({});
  });
});

describe('long utm values', () => {
  it('cuts a 600-character utm_content instead of dropping it or failing', () => {
    const long = 'x'.repeat(600);
    const params = new URLSearchParams({ utm_content: long, utm_source: 'newsletter' });
    expect(pickCampaignParams(params)).toEqual([
      ['utm_content', 'x'.repeat(UTM_VALUE_MAX_LENGTH)],
      ['utm_source', 'newsletter'],
    ]);
  });
});

describe('checkoutResumePath', () => {
  it('resumes the Pro checkout on the localized pricing page with the campaign params', () => {
    expect(checkoutResumePath('es', 'pro', [['promo', 'CYBER99']])).toBe('/pricing?plan=pro&checkout=1&promo=CYBER99');
    expect(checkoutResumePath('fr', 'pro')).toBe('/fr/pricing?plan=pro&checkout=1');
  });
});

describe('isCheckoutResumeRedirect', () => {
  it('spots the way back to checkout, in any locale and with campaign params', () => {
    expect(isCheckoutResumeRedirect(checkoutResumePath('es', 'pro'))).toBe(true);
    expect(isCheckoutResumeRedirect(checkoutResumePath('en', 'pro', [['utm_source', 'diagnostico']]))).toBe(true);
    expect(isCheckoutResumeRedirect('/es/pricing?plan=pro&checkout=1')).toBe(true);
    expect(isCheckoutResumeRedirect('/pricing/?checkout=1')).toBe(true);
  });

  it('ignores the plain pricing page and every other redirect', () => {
    expect(isCheckoutResumeRedirect('/pricing?plan=pro')).toBe(false);
    expect(isCheckoutResumeRedirect('/oferta?checkout=1')).toBe(false);
    expect(isCheckoutResumeRedirect('')).toBe(false);
    expect(isCheckoutResumeRedirect('/de/pricing?checkout=1')).toBe(false);
  });
});
