// @vitest-environment node
/** `nextSubscriptionState`: what one Stripe event does to its subscription row, decided without a database. */
import { describe, expect, it } from 'vitest';
import { nextSubscriptionState } from '../../../convex/billing';
import type { Doc, Id } from '../../../convex/_generated/dataModel';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 24, 12);
const userId = 'user_1' as Id<'users'>;
const clock = { userId, now: NOW, eventCreatedAt: NOW - 1000 };

function row(fields: Partial<Doc<'billingSubscriptions'>> = {}): Doc<'billingSubscriptions'> {
  return {
    _id: 'sub_row_1' as Id<'billingSubscriptions'>,
    _creationTime: NOW - DAY_MS,
    userId,
    planCode: 'pro_3m_150',
    status: 'active',
    stripeCheckoutSessionId: 'cs_1',
    expiresAt: NOW + 60 * DAY_MS,
    lastStripeEventAt: NOW - DAY_MS,
    createdAt: NOW - DAY_MS,
    updatedAt: NOW - DAY_MS,
    ...fields,
  };
}

const checkout = {
  stripeEventId: 'evt_1',
  type: 'checkout.session.completed',
  stripeCheckoutSessionId: 'cs_2',
  planCode: 'pro_3m_150',
  status: 'active' as const,
  currentPeriodEnd: NOW + 90 * DAY_MS,
};

describe('nextSubscriptionState', () => {
  it('writes a new purchase and reports it granted', () => {
    const decision = nextSubscriptionState(null, checkout, null, clock);
    expect(decision).toMatchObject({
      kind: 'write',
      granted: true,
      fields: { userId, planCode: 'pro_3m_150', status: 'active', expiresAt: NOW + 90 * DAY_MS },
    });
  });

  it('skips an event older than the last one applied to the row', () => {
    const decision = nextSubscriptionState(row(), { ...checkout, stripeCheckoutSessionId: 'cs_1' }, null, {
      ...clock,
      eventCreatedAt: NOW - 2 * DAY_MS,
    });
    expect(decision.kind).toBe('skip');
  });

  it('never revives a canceled row with an event of the same second', () => {
    const canceled = row({ status: 'canceled', lastStripeEventAt: clock.eventCreatedAt });
    expect(nextSubscriptionState(canceled, { ...checkout, stripeCheckoutSessionId: 'cs_1' }, null, clock).kind).toBe(
      'skip',
    );
  });

  it('refuses a second checkout of a live one-off plan as an overlap', () => {
    expect(nextSubscriptionState(row(), checkout, null, clock)).toEqual({
      kind: 'overlap',
      existingSubscriptionId: 'sub_row_1',
    });
  });

  it('never moves the expiry of a purchase processed twice later', () => {
    const decision = nextSubscriptionState(
      row(),
      { ...checkout, stripeCheckoutSessionId: 'cs_1', currentPeriodEnd: NOW + 200 * DAY_MS },
      null,
      clock,
    );
    expect(decision).toMatchObject({ kind: 'write', fields: { expiresAt: NOW + 60 * DAY_MS } });
  });

  it('grants nothing for a refunded payment, and stores the plan paused while a dispute is open', () => {
    expect(nextSubscriptionState(null, checkout, { type: 'charge.refunded' }, clock).kind).toBe('skip');
    const paused = nextSubscriptionState(
      null,
      checkout,
      { type: 'charge.dispute.created', stripeDisputeId: 'dp_1' },
      clock,
    );
    expect(paused).toMatchObject({
      kind: 'pause',
      fields: { status: 'canceled', disputeHold: { status: 'active', stripeDisputeId: 'dp_1', pausedAt: NOW } },
    });
  });

  it('keeps a paused row paused: a renewal only updates what a won dispute restores', () => {
    const held = row({
      planCode: 'followup_monthly_1999',
      status: 'canceled',
      expiresAt: undefined,
      disputeHold: { status: 'active', currentPeriodEnd: NOW, pausedAt: NOW - DAY_MS },
    });
    const decision = nextSubscriptionState(
      held,
      {
        stripeEventId: 'evt_2',
        type: 'customer.subscription.updated',
        status: 'active',
        currentPeriodEnd: NOW + 30 * DAY_MS,
      },
      null,
      clock,
    );
    expect(decision).toMatchObject({
      kind: 'write',
      granted: false,
      fields: { disputeHold: { status: 'active', currentPeriodEnd: NOW + 30 * DAY_MS, pausedAt: NOW - DAY_MS } },
    });
    expect(decision.kind === 'write' && 'status' in decision.fields).toBe(false);
  });

  it("applies an event that names no plan to the row's plan, keeping what it does not carry", () => {
    const decision = nextSubscriptionState(
      row({ planCode: 'basic_monthly_19', expiresAt: undefined, currentPeriodEnd: NOW + DAY_MS }),
      { stripeEventId: 'evt_3', type: 'invoice.payment_failed', status: 'past_due' },
      null,
      clock,
    );
    expect(decision).toMatchObject({ kind: 'write', granted: false, fields: { status: 'past_due' } });
    expect(decision.kind === 'write' && 'currentPeriodEnd' in decision.fields).toBe(false);
  });

  it('does not reactivate the subscription of a refused voucher', () => {
    const decision = nextSubscriptionState(
      row({ status: 'canceled', lastStripeEventAt: undefined }),
      { stripeEventId: 'evt_4', type: 'customer.subscription.updated', status: 'active' },
      { type: 'voucher.rejected' },
      clock,
    );
    expect(decision.kind).toBe('skip');
  });

  it('records a refund that arrives before its checkout, and fails an event it cannot place', () => {
    const noRow = { stripeEventId: 'evt_5', status: 'canceled' as const };
    expect(nextSubscriptionState(null, { ...noRow, type: 'charge.refunded' }, null, clock)).toEqual({
      kind: 'refundMark',
    });
    expect(nextSubscriptionState(null, { ...noRow, type: 'customer.subscription.deleted' }, null, clock).kind).toBe(
      'skip',
    );
    expect(nextSubscriptionState(null, { ...noRow, type: 'invoice.payment_failed' }, null, clock).kind).toBe('fail');
  });
});
