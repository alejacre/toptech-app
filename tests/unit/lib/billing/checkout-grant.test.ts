// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { checkoutGrant, checkoutPlanCode } from '@/lib/billing/checkout-grant';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAID_AT = Date.UTC(2026, 10, 1);

function session(fields: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    id: 'cs_1',
    customer: 'cus_1',
    subscription: null,
    payment_intent: 'pi_1',
    metadata: { planCode: 'pro_3m_150', locale: 'en' },
    amount_subtotal: 15_000,
    amount_total: 15_000,
    currency: 'eur',
    total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
    custom_fields: [],
    ...fields,
  } as unknown as Stripe.Checkout.Session;
}

describe('checkoutPlanCode', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reads the plan from the metadata, else from the first line price', () => {
    vi.stubEnv('STRIPE_PRICE_ELITE_3M_500', 'price_elite');
    expect(checkoutPlanCode(session())).toBe('pro_3m_150');
    expect(
      checkoutPlanCode(
        session({
          metadata: {},
          line_items: { data: [{ price: { id: 'price_elite' } }] } as unknown as Stripe.Checkout.Session['line_items'],
        }),
      ),
    ).toBe('elite_3m_500');
    expect(checkoutPlanCode(session({ metadata: { planCode: 'basic_monthly_19' } }))).toBeUndefined();
  });
});

describe('checkoutGrant', () => {
  it('grants an active one-off plan whose days count from the payment', () => {
    expect(checkoutGrant(session(), 'pro_3m_150', PAID_AT)).toEqual({
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: undefined,
      stripeCheckoutSessionId: 'cs_1',
      stripePaymentIntentId: 'pi_1',
      planCode: 'pro_3m_150',
      status: 'active',
      currentPeriodEnd: PAID_AT + 90 * DAY_MS,
      voucherRedemption: undefined,
      purchaseConfirmation: {
        locale: 'en',
        amountTotal: 15_000,
        currency: 'eur',
        immediateStartRequested: false,
        paidAt: PAID_AT,
      },
    });
  });

  it('reads the ids of an expanded session (verify-session) as of a plain one (webhook)', () => {
    const expanded = session({
      customer: { id: 'cus_1' } as Stripe.Customer,
      payment_intent: { id: 'pi_1' } as Stripe.PaymentIntent,
      subscription: { id: 'sub_1' } as Stripe.Subscription,
    });
    expect(checkoutGrant(expanded, 'followup_monthly_1999', PAID_AT)).toMatchObject({
      stripeCustomerId: 'cus_1',
      stripePaymentIntentId: 'pi_1',
      stripeSubscriptionId: 'sub_1',
      currentPeriodEnd: undefined,
    });
  });

  it('carries a full-discount voucher', () => {
    const voucher = session({
      amount_total: 0,
      total_details: { amount_discount: 15_000, amount_shipping: 0, amount_tax: 0 },
    });
    expect(checkoutGrant(voucher, 'pro_3m_150', PAID_AT).voucherRedemption).toEqual({
      amountDiscount: 15_000,
      currency: 'eur',
    });
  });
});
