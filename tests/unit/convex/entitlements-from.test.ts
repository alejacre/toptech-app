// @vitest-environment node
/** `entitlementsFrom`: an account's entitlements from its rows, flags and talk passes, without a database. */
import { describe, expect, it } from 'vitest';
import { entitlementsFrom } from '../../../convex/lib/billingHelpers';
import type { Doc, Id } from '../../../convex/_generated/dataModel';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 24, 12);

function sub(fields: Partial<Doc<'billingSubscriptions'>>): Doc<'billingSubscriptions'> {
  return {
    _id: `row_${fields.planCode}` as Id<'billingSubscriptions'>,
    _creationTime: NOW - DAY_MS,
    userId: 'user_1' as Id<'users'>,
    planCode: 'pro_3m_150',
    status: 'active',
    createdAt: NOW - DAY_MS,
    updatedAt: NOW - DAY_MS,
    ...fields,
  };
}

const pass = { from: NOW - 60_000, to: NOW + 2 * 60 * 60 * 1000 };

describe('entitlementsFrom', () => {
  it('gives an admin unlimited Elite, whatever the rows say', () => {
    expect(entitlementsFrom([], { isAdmin: true }, null, NOW)).toMatchObject({
      planCode: 'elite_6m_1500',
      usageWindow: 'unlimited',
      canUsePremium: true,
    });
  });

  it('gives a tester unlimited access for 30 days only', () => {
    const recent = entitlementsFrom([], { isTester: true, testerActivatedAt: NOW - DAY_MS }, null, NOW);
    expect(recent).toMatchObject({ usageWindow: 'unlimited', expiresAt: NOW + 29 * DAY_MS });
    const old = entitlementsFrom([], { isTester: true, testerActivatedAt: NOW - 31 * DAY_MS }, null, NOW);
    expect(old.planCode).toBe('free');
  });

  it('picks Elite over a newer live Follow-up, and counts Elite usage from its start', () => {
    const elite = sub({ planCode: 'elite_3m_500', expiresAt: NOW + 30 * DAY_MS });
    const followup = sub({ planCode: 'followup_monthly_1999', currentPeriodEnd: NOW + 10 * DAY_MS });
    expect(entitlementsFrom([followup, elite], {}, null, NOW)).toMatchObject({
      planCode: 'elite_3m_500',
      usageWindow: 'subscription',
      subscriptionStartAt: NOW + 30 * DAY_MS - 90 * DAY_MS,
    });
  });

  it('maps a legacy plan to the entitlements of the plan still sold', () => {
    const legacy = sub({ planCode: 'basic_yearly_180', currentPeriodEnd: NOW + 100 * DAY_MS });
    expect(entitlementsFrom([legacy], {}, null, NOW)).toMatchObject({
      planCode: 'basic_yearly_180',
      modelTier: 'haiku',
      usageWindow: 'monthly',
    });
  });

  it('reports a lapsed plan as Free with its status, and lets a running talk pass replace it', () => {
    const lapsed = sub({ expiresAt: NOW - DAY_MS });
    expect(entitlementsFrom([lapsed], {}, null, NOW)).toMatchObject({ planCode: 'free', status: 'expired' });
    expect(entitlementsFrom([lapsed], {}, [pass], NOW)).toMatchObject({
      planCode: 'live_pass',
      subscriptionStartAt: pass.from,
      expiresAt: pass.to,
    });
  });

  it('never lets a talk pass replace a live paid plan', () => {
    const pro = sub({ expiresAt: NOW + DAY_MS });
    expect(entitlementsFrom([pro], {}, [pass], NOW).planCode).toBe('pro_3m_150');
  });
});
