// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { includedSessionsFor, TOOLS_CONTRACT_VERSION } from '../../../convex/lib/coachingSessions';
import {
  madridEndOfDay,
  REFUND_AFTER_NOTICE_MS,
  SESSION_PRICE_CENTS,
  suggestWithdrawalRefund,
  withdrawalDeadline,
} from '../../../convex/lib/withdrawal';
import { withdrawalAdminRecipient } from '../../../convex/lib/withdrawalAckEmail';
import { PLAN_CATALOGUE, WITHDRAWABLE_PLAN_CODES, planOf } from '../../../src/lib/constants/plans';

const DAY = 24 * 60 * 60 * 1000;

describe('withdrawalDeadline (14 calendar days, TRLGDCU art. 104)', () => {
  it('ends at the close of the 14th Madrid day after the purchase day', () => {
    // 3 Nov 2026 10:00 Madrid (UTC+1) -> last instant of 17 Nov 2026 Madrid = 22:59:59.999 UTC.
    const purchasedAt = Date.UTC(2026, 10, 3, 9, 0, 0);
    expect(withdrawalDeadline(purchasedAt)).toBe(Date.UTC(2026, 10, 17, 22, 59, 59, 999));
  });

  it('uses the Madrid calendar day, not the UTC one, for a late-night purchase', () => {
    // 3 Nov 2026 23:30 UTC is already 4 Nov 00:30 in Madrid.
    const purchasedAt = Date.UTC(2026, 10, 3, 23, 30, 0);
    expect(withdrawalDeadline(purchasedAt)).toBe(Date.UTC(2026, 10, 18, 22, 59, 59, 999));
  });

  it('follows summer time (UTC+2)', () => {
    const purchasedAt = Date.UTC(2026, 5, 1, 10, 0, 0);
    expect(withdrawalDeadline(purchasedAt)).toBe(Date.UTC(2026, 5, 15, 21, 59, 59, 999));
  });

  it('gives the buyer the refund 14 days after the notice', () => {
    expect(REFUND_AFTER_NOTICE_MS).toBe(14 * DAY);
  });
});

describe('madridEndOfDay', () => {
  it('is the last instant of that calendar day in Madrid, in winter and summer time', () => {
    expect(madridEndOfDay('2026-11-05')).toBe(Date.UTC(2026, 10, 5, 22, 59, 59, 999));
    expect(madridEndOfDay('2026-06-15')).toBe(Date.UTC(2026, 5, 15, 21, 59, 59, 999));
  });

  it('refuses anything that is not a YYYY-MM-DD date', () => {
    expect(() => madridEndOfDay('2026-13-01')).toThrow();
    expect(() => madridEndOfDay('yesterday')).toThrow();
  });
});

describe('included sessions by contract', () => {
  it('counts the sessions a plan included only for purchases under the old contract (no version)', () => {
    expect(TOOLS_CONTRACT_VERSION).toBe('tools-2026-11');
    expect(includedSessionsFor('pro_3m_150', undefined)).toBe(1);
    expect(includedSessionsFor('elite_3m_500', undefined)).toBe(3);
    expect(includedSessionsFor('pro_3m_150', TOOLS_CONTRACT_VERSION)).toBe(0);
    expect(includedSessionsFor('followup_monthly_1999', undefined)).toBe(0);
  });

  it('refunds a tools-only Pro in full, even with old session rows', () => {
    expect(
      suggestWithdrawalRefund({
        contractVersion: TOOLS_CONTRACT_VERSION,
        planCode: 'pro_3m_150',
        pricePaidCents: 9_900,
        sessionsHeld: 1,
      }),
    ).toMatchObject({ suggestedCents: 9_900, sessionsHeld: 0, includedSessions: 0 });
  });

  it('keeps 120 € off per held session for an old-contract Pro bought at any date', () => {
    expect(suggestWithdrawalRefund({ planCode: 'pro_3m_150', pricePaidCents: 15_000, sessionsHeld: 1 })).toMatchObject({
      suggestedCents: 3_000,
      includedSessions: 1,
    });
  });
});

describe('suggestWithdrawalRefund (no session held: everything back; else 120 € off per session held)', () => {
  it('refunds everything when no session was held, whatever the days used', () => {
    for (const planCode of ['pro_3m_150', 'elite_3m_500', 'followup_monthly_1999'] as const) {
      const quote = suggestWithdrawalRefund({
        planCode,
        pricePaidCents: 15_000,
        sessionsHeld: 0,
      });
      expect(quote.suggestedCents).toBe(15_000);
    }
  });

  it('takes 120 € off for each session held', () => {
    expect(
      suggestWithdrawalRefund({
        planCode: 'elite_3m_500',
        pricePaidCents: 50_000,
        sessionsHeld: 1,
      }),
    ).toMatchObject({ suggestedCents: 38_000, sessionsHeld: 1, includedSessions: 3, sessionPriceCents: 12_000 });
    expect(
      suggestWithdrawalRefund({
        planCode: 'elite_3m_500',
        pricePaidCents: 50_000,
        sessionsHeld: 3,
      }).suggestedCents,
    ).toBe(14_000);
    expect(
      suggestWithdrawalRefund({
        planCode: 'pro_3m_150',
        pricePaidCents: 15_000,
        sessionsHeld: 1,
      }).suggestedCents,
    ).toBe(3_000);
  });

  it('never suggests less than zero, nor counts more sessions than the plan includes', () => {
    expect(
      suggestWithdrawalRefund({
        planCode: 'pro_3m_150',
        pricePaidCents: 10_000,
        sessionsHeld: 1,
      }).suggestedCents,
    ).toBe(0);
    expect(
      suggestWithdrawalRefund({
        planCode: 'pro_3m_150',
        pricePaidCents: 15_000,
        sessionsHeld: 4,
      }),
    ).toMatchObject({
      suggestedCents: 3_000,
      sessionsHeld: 1,
    });
    // Follow-up includes no session: always the full amount.
    expect(
      suggestWithdrawalRefund({
        planCode: 'followup_monthly_1999',
        pricePaidCents: 1_999,
        sessionsHeld: 2,
      }).suggestedCents,
    ).toBe(1_999);
  });

  it.each(WITHDRAWABLE_PLAN_CODES)(
    'deducts from a %s purchase at most the sessions the catalogue says it included',
    (planCode) => {
      const included = planOf(planCode)?.includedSessions?.count ?? 0;
      const price = PLAN_CATALOGUE[planCode].listPriceCents;
      const quote = suggestWithdrawalRefund({ planCode, pricePaidCents: price, sessionsHeld: 10 });
      expect(quote.includedSessions).toBe(included);
      expect(price - quote.suggestedCents).toBe(Math.min(price, included * SESSION_PRICE_CENTS));
    },
  );
});

describe('withdrawalAdminRecipient', () => {
  it('tells the address named in the terms on production', () => {
    expect(withdrawalAdminRecipient({ CONVEX_CLOUD_URL: 'https://happy-animal-123.convex.cloud' })).toBe(
      'admin@toptech.es',
    );
  });

  it('mails only an explicit address elsewhere, so dev tests do not reach the real inbox', () => {
    expect(withdrawalAdminRecipient({ CONVEX_CLOUD_URL: 'https://cool-otter-456.convex.cloud' })).toBeNull();
    expect(
      withdrawalAdminRecipient({
        CONVEX_CLOUD_URL: 'https://cool-otter-456.convex.cloud',
        WITHDRAWAL_NOTIFY_TO: ' Dev@Example.com ',
      }),
    ).toBe('dev@example.com');
  });
});

describe('withdrawal rules in the browser', () => {
  it('load without the Convex server module, which reads process.env and breaks /admin/users', async () => {
    vi.resetModules();
    const serverModule = vi.fn(() => ({ env: {} }));
    vi.doMock('../../../convex/_generated/server', serverModule);
    await import('../../../convex/lib/withdrawal');
    expect(serverModule).not.toHaveBeenCalled();
    vi.doUnmock('../../../convex/_generated/server');
  });
});
