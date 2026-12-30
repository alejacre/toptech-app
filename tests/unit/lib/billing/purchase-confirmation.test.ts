// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { checkoutPaidAt, getPurchaseConfirmation } from '@/lib/billing/purchase-confirmation';

const PAID_AT = 1_760_000_500_000;

function session(overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    id: 'cs_test',
    created: 1_760_000_000,
    amount_total: 15_000,
    currency: 'eur',
    locale: null,
    metadata: { planCode: 'pro_3m_150', appUserId: 'user_1', locale: 'fr' },
    customer_details: { email: 'buyer@example.com', name: 'Ana Buyer' },
    custom_fields: [
      {
        key: 'immediatestart',
        type: 'dropdown',
        dropdown: { value: 'requested', options: [] },
      },
    ],
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

describe('getPurchaseConfirmation', () => {
  it('builds the confirmation from a paid checkout with the start request, without buyer identity', () => {
    expect(getPurchaseConfirmation(session(), 'pro_3m_150', PAID_AT)).toEqual({
      locale: 'fr',
      amountTotal: 15_000,
      currency: 'eur',
      immediateStartRequested: true,
      paidAt: PAID_AT,
    });
  });

  it('carries the tools-only contract version the new checkout stamps, and nothing for an old checkout', () => {
    const stamped = session({ metadata: { planCode: 'pro_3m_150', locale: 'fr', contractVersion: 'tools-2026-11' } });
    expect(getPurchaseConfirmation(stamped, 'pro_3m_150', PAID_AT)).toMatchObject({ contractVersion: 'tools-2026-11' });
    expect(getPurchaseConfirmation(session(), 'pro_3m_150', PAID_AT)).not.toHaveProperty('contractVersion');
    // Only the known version counts; anything else reads as the old contract.
    const forged = session({ metadata: { planCode: 'pro_3m_150', contractVersion: 'other' } });
    expect(getPurchaseConfirmation(forged, 'pro_3m_150', PAID_AT)).not.toHaveProperty('contractVersion');
  });

  it('covers the follow-up plan, which goes through the same checkout', () => {
    expect(getPurchaseConfirmation(session({ amount_total: 1_999 }), 'followup_monthly_1999', PAID_AT)).toMatchObject({
      amountTotal: 1_999,
      immediateStartRequested: true,
    });
  });

  it('records no start request when the field is missing or holds another value', () => {
    expect(
      getPurchaseConfirmation(session({ custom_fields: [] }), 'elite_3m_500', PAID_AT)?.immediateStartRequested,
    ).toBe(false);
    const other = session({
      custom_fields: [{ key: 'immediatestart', dropdown: { value: 'other' } }] as never,
    });
    expect(getPurchaseConfirmation(other, 'elite_3m_500', PAID_AT)?.immediateStartRequested).toBe(false);
  });

  it("falls back to Stripe's locale, and drops locales the app does not have", () => {
    const noMeta = session({ metadata: { planCode: 'pro_3m_150' }, locale: 'it' });
    expect(getPurchaseConfirmation(noMeta, 'pro_3m_150', PAID_AT)?.locale).toBe('it');
    const unknown = session({ metadata: { planCode: 'pro_3m_150' }, locale: 'de' });
    expect(getPurchaseConfirmation(unknown, 'pro_3m_150', PAID_AT)?.locale).toBeUndefined();
  });

  it('omits an unknown amount and currency', () => {
    const result = getPurchaseConfirmation(session({ amount_total: null, currency: null }), 'pro_3m_150', PAID_AT);
    expect(result).not.toHaveProperty('amountTotal');
    expect(result).not.toHaveProperty('currency');
  });

  it('returns nothing for plans without a confirmation email', () => {
    expect(getPurchaseConfirmation(session(), 'elite_6m_1500', PAID_AT)).toBeUndefined();
    expect(getPurchaseConfirmation(session(), 'pro_monthly_4900', PAID_AT)).toBeUndefined();
  });
});

describe('checkoutPaidAt', () => {
  it('uses the charge time when the payment is expanded', () => {
    const paid = session({ payment_intent: { latest_charge: { created: 1_760_000_900 } } } as never);
    expect(checkoutPaidAt(paid)).toBe(1_760_000_900_000);
    expect(checkoutPaidAt(paid, PAID_AT)).toBe(1_760_000_900_000);
  });

  it('falls back to the given payment time, then to the session creation', () => {
    const unexpanded = session({ payment_intent: 'pi_123' } as never);
    expect(checkoutPaidAt(unexpanded, PAID_AT)).toBe(PAID_AT);
    expect(checkoutPaidAt(unexpanded)).toBe(1_760_000_000_000);
  });
});
