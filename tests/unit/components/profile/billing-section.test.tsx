import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({
  search: new URLSearchParams(),
  replace: vi.fn(),
  track: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.search,
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => ({ user: { email: 'ana@example.com' } }) }));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));

// Amounts stay visible in the usage messages; every other message is its key.
vi.mock('next-intl', () => ({
  useLocale: () => 'es',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values && 'remaining' in values ? `${key}: ${values.remaining} of ${values.total}` : key,
}));

import { BillingSection } from '@/app/[locale]/(app)/profile/_components/billing-section';

function withQueries(results: Record<string, unknown>) {
  mockUseQuery.mockImplementation((ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === 'skip' ? undefined : results[getFunctionName(ref)],
  );
}

/** What the usage list says about a tool. */
function usage(feature: string) {
  return screen.getByText(`checkoutSuccess.features.${feature}`).nextElementSibling;
}

describe('BillingSection', () => {
  beforeEach(() => {
    mocks.search = new URLSearchParams();
    mocks.replace.mockClear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the plan and its usage, without a status when it is simply active', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        stripeCustomerId: 'cus_1',
        entitlements: { planCode: 'pro_3m_150', status: 'active', remainingByFeature: { cvRoast: 2 } },
      },
    });
    render(<BillingSection />);

    expect(screen.getByText('billing.planNames.pro_3m_150')).toBeInTheDocument();
    expect(screen.queryByTestId('billing-status')).not.toBeInTheDocument();
    expect(screen.getByText('billing.usage.title')).toBeInTheDocument();
    // A one-time plan has no subscription to manage.
    expect(screen.queryByRole('button', { name: 'billing.manage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'billing.buyPro' })).not.toBeInTheDocument();
  });

  it('says what is left of each tool and marks features the plan does not include', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: {
          planCode: 'free',
          status: 'none',
          remainingByFeature: { cvRoast: 0, linkedin: 1, coverLetter: 0 },
        },
      },
    });
    render(<BillingSection />);

    // Spent: nothing left, and it stands out.
    expect(usage('cvRoast')).toHaveTextContent('0 of 1');
    expect(usage('cvRoast')).toHaveClass('text-destructive');
    expect(usage('linkedin')).toHaveTextContent('1 of 1');
    // Not in the plan: no "0 of 0" in red.
    expect(usage('coverLetter')?.textContent).toBe('billing.usage.notIncluded');
    expect(usage('coverLetter')).not.toHaveClass('text-destructive');
  });

  it('uses the server limit for an admin grant on a tool the plan does not include', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: {
          planCode: 'free',
          status: 'none',
          remainingByFeature: { coverLetter: 2 },
          limitByFeature: { coverLetter: 2 },
        },
      },
    });
    render(<BillingSection />);

    expect(usage('coverLetter')).toHaveTextContent('2 of 2');
  });

  it('uses the server limits for a legacy plan code instead of the Free table', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: {
          planCode: 'premium_3m_oneoff',
          status: 'active',
          remainingByFeature: { cvRoast: 20 },
          limitByFeature: { cvRoast: 24 },
        },
      },
    });
    render(<BillingSection />);

    expect(usage('cvRoast')).toHaveTextContent('20 of 24');
  });

  it('shows unlimited, with no amount, when the server reports no cap', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: {
          planCode: 'free',
          status: 'none',
          remainingByFeature: { cvRoast: null },
          limitByFeature: { cvRoast: null },
        },
      },
    });
    render(<BillingSection />);

    expect(usage('cvRoast')?.textContent).toBe('billing.usage.unlimited');
  });

  it('never clamps an over-plan grant when the server sends no limits (older backend)', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: { planCode: 'free', status: 'none', remainingByFeature: { cvRoast: 5, coverLetter: 3 } },
      },
    });
    render(<BillingSection />);

    expect(usage('cvRoast')).toHaveTextContent('5 of 5');
    // A grant on a tool the Free table lacks still counts as included.
    expect(usage('coverLetter')).toHaveTextContent('3 of 3');
  });

  it('offers Pro, and never the retired Elite, to a free account', () => {
    withQueries({ 'billing:getMyBillingProfile': null });
    render(<BillingSection />);

    expect(screen.getByText('billing.planNames.free')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'billing.buyPro' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /buyElite/ })).not.toBeInTheDocument();
  });

  it('confirms a Stripe return with the banner, no session card, and drops the query', async () => {
    mocks.search = new URLSearchParams('billing=success&session_id=cs_123');
    withQueries({ 'billing:getMyBillingProfile': { entitlements: { planCode: 'pro_3m_150', status: 'active' } } });
    render(<BillingSection />);

    expect(screen.getByText('billing.syncing')).toBeInTheDocument();
    expect(await screen.findByText('checkoutSuccess.title')).toBeInTheDocument();
    expect(screen.queryByText(/session/i)).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/billing/verify-session', expect.objectContaining({ method: 'POST' }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/es/profile/plan', { scroll: false }));
  });

  it.each([
    [2, /^billing\.withdrawal\.confirmBodyHeldSessions$/],
    [0, /^billing\.withdrawal\.confirmBody$/],
  ])('words the withdrawal confirm step by the sessions held (%i)', async (sessionsHeld, body) => {
    const user = userEvent.setup();
    withQueries({
      'billing:getMyBillingProfile': { entitlements: { planCode: 'pro_3m_150', status: 'active' } },
      'withdrawals:getMine': {
        subscriptionId: 'sub_1',
        planCode: 'pro_3m_150',
        deadline: 1,
        sessionsHeld,
        request: null,
      },
    });
    render(<BillingSection />);

    await user.click(screen.getByRole('button', { name: 'billing.withdrawal.button' }));

    expect(screen.getByText(body)).toBeInTheDocument();
  });

  it('keeps showing an old Elite plan by its name', () => {
    withQueries({ 'billing:getMyBillingProfile': { entitlements: { planCode: 'elite_3m_500', status: 'active' } } });
    render(<BillingSection />);

    expect(screen.getByText('billing.planNames.elite_3m_500')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows a free plan with no end date and no status instead of "no active plan"', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: { planCode: 'free', status: 'none', remainingByFeature: { cvRoast: 1 } },
      },
    });
    render(<BillingSection />);

    expect(screen.getByText('billing.planNames.free')).toBeInTheDocument();
    expect(screen.queryByTestId('billing-status')).not.toBeInTheDocument();
    expect(screen.queryByText('billing.statusLabels.none')).not.toBeInTheDocument();
    expect(screen.getByText('billing.noExpiry')).toBeInTheDocument();
  });

  it('keeps the lapsed status of a free account whose subscription ended', () => {
    withQueries({
      'billing:getMyBillingProfile': {
        entitlements: { planCode: 'free', status: 'expired', remainingByFeature: { cvRoast: 0 } },
      },
    });
    render(<BillingSection />);

    expect(screen.getByText('billing.statusLabels.expired')).toBeInTheDocument();
    expect(screen.queryByText('billing.noExpiry')).not.toBeInTheDocument();
  });

  it('shows no plan status or end date until the billing profile has loaded', () => {
    withQueries({});
    render(<BillingSection />);

    expect(screen.queryByText('billing.statusLabels.active')).not.toBeInTheDocument();
    expect(screen.queryByText('billing.statusLabels.none')).not.toBeInTheDocument();
    expect(screen.queryByText('billing.noExpiry')).not.toBeInTheDocument();
    expect(screen.getByTestId('billing-status')).toHaveAttribute('aria-busy', 'true');
  });

  describe('right of withdrawal (TRLGDCU art. 106)', () => {
    const DEADLINE = Date.UTC(2026, 10, 17, 22, 59, 59, 999);
    const PRO = { entitlements: { planCode: 'pro_3m_150', status: 'active' } };
    beforeEach(() => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    });

    function withWithdrawal(withdrawal: unknown) {
      withQueries({ 'billing:getMyBillingProfile': PRO, 'withdrawals:getMine': withdrawal });
    }

    it('leaves room for the phone tab bar under the card', () => {
      withWithdrawal({ subscriptionId: 'sub_1', planCode: 'pro_3m_150', deadline: DEADLINE, request: null });
      render(<BillingSection />);
      const card = screen.getByRole('region', { name: 'billing.withdrawal.title' });
      expect(card.className).toContain('mb-[calc(5rem+env(safe-area-inset-bottom))]');
      expect(card.className).toContain('lg:mb-0');
    });

    it('shows the button with its deadline only while withdrawal applies', () => {
      withWithdrawal({ subscriptionId: 'sub_1', planCode: 'pro_3m_150', deadline: DEADLINE, request: null });
      const { unmount } = render(<BillingSection />);
      expect(screen.getByRole('button', { name: 'billing.withdrawal.button' })).toBeEnabled();
      expect(screen.getByText('billing.withdrawal.deadline')).toBeInTheDocument();
      unmount();

      withWithdrawal(null);
      render(<BillingSection />);
      expect(screen.queryByRole('button', { name: 'billing.withdrawal.button' })).not.toBeInTheDocument();
    });

    it('asks to confirm, can go back, and records the request once confirmed', async () => {
      const user = userEvent.setup();
      withWithdrawal({ subscriptionId: 'sub_1', planCode: 'pro_3m_150', deadline: DEADLINE, request: null });
      render(<BillingSection />);

      await user.click(screen.getByRole('button', { name: 'billing.withdrawal.button' }));
      expect(screen.getByRole('heading', { name: 'billing.withdrawal.confirmTitle' })).toBeInTheDocument();
      expect(screen.getByText('billing.withdrawal.confirmBody')).toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'billing.withdrawal.cancel' }));
      expect(screen.queryByText('billing.withdrawal.confirmBody')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'billing.withdrawal.button' }));
      await user.click(screen.getByRole('button', { name: 'billing.withdrawal.confirmButton' }));

      expect(fetch).toHaveBeenCalledWith('/api/billing/withdraw', expect.objectContaining({ method: 'POST' }));
      expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual({
        subscriptionId: 'sub_1',
        locale: 'es',
      });
      expect(await screen.findByRole('status')).toHaveTextContent('billing.withdrawal.done');
    });

    it('says how to withdraw by email when the request fails', async () => {
      const user = userEvent.setup();
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409 }));
      withWithdrawal({ subscriptionId: 'sub_1', planCode: 'pro_3m_150', deadline: DEADLINE, request: null });
      render(<BillingSection />);

      await user.click(screen.getByRole('button', { name: 'billing.withdrawal.button' }));
      await user.click(screen.getByRole('button', { name: 'billing.withdrawal.confirmButton' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('billing.withdrawal.error');
    });

    it('shows a request already made instead of the button', () => {
      withWithdrawal({
        subscriptionId: 'sub_1',
        planCode: 'pro_3m_150',
        deadline: DEADLINE,
        request: { status: 'received', requestedAt: Date.UTC(2026, 10, 5) },
      });
      render(<BillingSection />);

      expect(screen.getByText('billing.withdrawal.alreadyRequested')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'billing.withdrawal.button' })).not.toBeInTheDocument();
    });
  });
});
