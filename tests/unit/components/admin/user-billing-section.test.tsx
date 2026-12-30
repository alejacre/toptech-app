import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { daysLeftUntil, UserBillingSection } from '@/components/admin/details/users/user-billing-section';

const DAY = 86_400_000;
const PAID_AT = Date.UTC(2026, 10, 3, 9, 0, 0);
const FOLLOWUP_SUB = {
  _id: 'sub_f',
  _creationTime: PAID_AT,
  planCode: 'followup_monthly_1999',
  status: 'active',
  stripeSubscriptionId: 'sub_stripe',
};
const SUB = {
  _id: 'sub_1',
  _creationTime: PAID_AT,
  planCode: 'elite_3m_500',
  status: 'active',
  stripeCheckoutSessionId: 'cs_1',
};

function quote(overrides: Record<string, unknown> = {}) {
  return {
    subscriptionId: 'sub_1',
    planCode: 'elite_3m_500',
    pricePaidCents: 50_000,
    suggestedCents: 38_000,
    sessionsHeld: 1,
    includedSessions: 3,
    sessionPriceCents: 12_000,
    sessionDates: [PAID_AT + DAY],
    currency: 'eur',
    purchasedAt: PAID_AT,
    withdrawalDeadline: PAID_AT + 14 * DAY,
    noticeAt: PAID_AT + 9 * DAY,
    refundBy: PAID_AT + 23 * DAY,
    refundable: true,
    ...overrides,
  };
}

const PENDING = {
  _id: 'wr_1',
  billingSubscriptionId: 'sub_1',
  planCode: 'elite_3m_500',
  requestedAt: PAID_AT + 9 * DAY,
  status: 'received',
  source: 'in_app',
};

function withData({
  requests = [PENDING],
  quotes = [quote()],
  subs = [SUB],
}: { requests?: unknown[]; quotes?: unknown[]; subs?: unknown[] } = {}) {
  mockUseQuery.mockImplementation((ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref);
    if (name === 'admin:getUserBillingDiagnostics') return { found: true, billingSubscriptions: subs };
    if (name === 'withdrawals:adminListForUser') return { requests, quotes };
    return undefined;
  });
}

describe('UserBillingSection (admin withdrawal refunds)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const reject = vi.fn();

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    reject.mockReset().mockResolvedValue({ success: true });
    mockUseMutation.mockReturnValue(reject as never);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the pending withdrawal and refunds the editable pro-rata suggestion', async () => {
    const user = userEvent.setup();
    withData();
    render(<UserBillingSection userId={'u1' as never} />);

    expect(screen.getByText('withdrawal.pending')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'cancelAndRefund' }));

    const amount = screen.getByRole('textbox', { name: 'withdrawal.amount' });
    expect(amount).toHaveValue('380,00');
    expect(screen.getByText('withdrawal.suggestion')).toBeInTheDocument();
    // The request date is the notice: no date to enter.
    expect(screen.queryByLabelText('withdrawal.noticeAt')).not.toBeInTheDocument();

    await user.clear(amount);
    await user.type(amount, '250');
    await user.click(screen.getByRole('button', { name: 'confirm' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ subscriptionId: 'sub_1', amountCents: 25_000 });
  });

  it('asks for the notice date of an email withdrawal and counts only the sessions held by then', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    withData({
      requests: [],
      quotes: [
        quote({
          noticeAt: null,
          refundBy: null,
          purchasedAt: now - 10 * DAY,
          withdrawalDeadline: now + 4 * DAY,
          sessionDates: [now - 3 * DAY],
        }),
      ],
    });
    render(<UserBillingSection userId={'u1' as never} />);

    expect(screen.queryByText('withdrawal.pending')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'cancelAndRefund' }));
    const amount = screen.getByRole('textbox', { name: 'withdrawal.amount' });
    // Notice today: the session three days ago counts.
    expect(amount).toHaveValue('380,00');

    // jsdom has no date picker: set the value as the browser would.
    const day = new Date(now - 5 * DAY);
    const value = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    fireEvent.change(screen.getByLabelText('withdrawal.noticeAt'), { target: { value } });
    expect(amount).toHaveValue('500,00');
    expect(screen.getByText('withdrawal.suggestionFull')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'confirm' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({ subscriptionId: 'sub_1', amountCents: 50_000 });
    // The end of the picked day in Madrid, whatever the admin's own time zone
    // (the withdrawal terms count Madrid days); the server clamps it to its own clock.
    const madrid = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    expect(madrid.format(new Date(sent.noticeAt))).toBe(`${value}, 23:59:59`);
    expect(madrid.format(new Date(sent.noticeAt + 1))).toMatch(/, 00:00:00$/);
  });

  it('does not send an amount above what was paid', async () => {
    const user = userEvent.setup();
    withData();
    render(<UserBillingSection userId={'u1' as never} />);

    await user.click(screen.getByRole('button', { name: 'cancelAndRefund' }));
    const amount = screen.getByRole('textbox', { name: 'withdrawal.amount' });
    await user.clear(amount);
    await user.type(amount, '900');

    expect(screen.getByRole('button', { name: 'confirm' })).toBeDisabled();
    expect(screen.getByText('withdrawal.amountInvalid')).toBeInTheDocument();
  });

  it('offers no refund once it is no longer allowed', () => {
    withData({ quotes: [quote({ refundable: false })] });
    render(<UserBillingSection userId={'u1' as never} />);
    expect(screen.queryByRole('button', { name: 'cancelAndRefund' })).not.toBeInTheDocument();
  });

  it('rejects a pending request after a confirm step, with an optional note', async () => {
    const user = userEvent.setup();
    withData();
    render(<UserBillingSection userId={'u1' as never} />);

    await user.click(screen.getByRole('button', { name: 'withdrawal.reject' }));
    expect(reject).not.toHaveBeenCalled();
    expect(screen.getByText('withdrawal.rejectConfirm')).toBeInTheDocument();
    await user.type(screen.getByLabelText('withdrawal.rejectNote'), 'Duplicate');
    await user.click(screen.getByRole('button', { name: 'withdrawal.reject' }));

    expect(reject).toHaveBeenCalledWith({ requestId: 'wr_1', note: 'Duplicate' });
    await waitFor(() => expect(screen.queryByText('withdrawal.rejectConfirm')).not.toBeInTheDocument());
  });

  it('says so when the rejection fails', async () => {
    const user = userEvent.setup();
    reject.mockRejectedValue(new Error('offline'));
    withData();
    render(<UserBillingSection userId={'u1' as never} />);

    await user.click(screen.getByRole('button', { name: 'withdrawal.reject' }));
    await user.click(screen.getByRole('button', { name: 'withdrawal.reject' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('withdrawal.rejectFailed');
  });

  it('shows the plan status in the admin language, not the raw code', () => {
    withData();
    render(<UserBillingSection userId={'u1' as never} />);
    expect(screen.getByText('statusLabels.active')).toBeInTheDocument();
    expect(screen.queryByText('active')).not.toBeInTheDocument();
  });

  it('counts 14 days left on the purchase day and 0 on the last day', () => {
    const purchase = Date.UTC(2026, 10, 3, 9, 0, 0);
    const deadline = Date.UTC(2026, 10, 17, 22, 59, 59, 999);
    expect(daysLeftUntil(deadline, purchase)).toBe(14);
    expect(daysLeftUntil(deadline, Date.UTC(2026, 10, 17, 9, 0, 0))).toBe(0);
    expect(daysLeftUntil(deadline, deadline + 1)).toBe(0);
  });

  it('warns when Stripe could not stop a Follow-up renewal', () => {
    withData({
      subs: [FOLLOWUP_SUB],
      requests: [
        {
          ...PENDING,
          _id: 'wr_f',
          billingSubscriptionId: 'sub_f',
          planCode: 'followup_monthly_1999',
          renewalStopFailed: true,
        },
      ],
      quotes: [quote({ subscriptionId: 'sub_f', planCode: 'followup_monthly_1999' })],
    });
    render(<UserBillingSection userId={'u1' as never} />);
    expect(screen.getByRole('alert')).toHaveTextContent('withdrawal.renewalStopFailed');
  });

  it('reminds the admin, before rejecting a Follow-up withdrawal, that its renewal was turned off', async () => {
    const user = userEvent.setup();
    withData({
      subs: [FOLLOWUP_SUB],
      requests: [{ ...PENDING, _id: 'wr_f', billingSubscriptionId: 'sub_f', planCode: 'followup_monthly_1999' }],
      quotes: [quote({ subscriptionId: 'sub_f', planCode: 'followup_monthly_1999' })],
    });
    render(<UserBillingSection userId={'u1' as never} />);

    await user.click(screen.getByRole('button', { name: 'withdrawal.reject' }));
    expect(screen.getByText('withdrawal.rejectRenewalNote')).toBeInTheDocument();
  });

  it('says nothing about renewals when rejecting a one-time plan', async () => {
    const user = userEvent.setup();
    withData();
    render(<UserBillingSection userId={'u1' as never} />);
    await user.click(screen.getByRole('button', { name: 'withdrawal.reject' }));
    expect(screen.queryByText('withdrawal.rejectRenewalNote')).not.toBeInTheDocument();
  });

  it('shows the withdrawal panel only on the live plan it belongs to, never on an older canceled plan', () => {
    const canceled = { ...SUB, _id: 'sub_old', planCode: 'pro_3m_150', status: 'canceled' };
    withData({ subs: [SUB, canceled] });
    render(<UserBillingSection userId={'u1' as never} />);

    expect(screen.getAllByText('withdrawal.pending')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'withdrawal.reject' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'cancelAndRefund' })).toHaveLength(1);
  });

  it('shows no refund deadline nor Rechazar once the plan is no longer live, only the request date', () => {
    // The row still reads "active" but the server no longer lists the plan as live (expired).
    withData({ quotes: [] });
    render(<UserBillingSection userId={'u1' as never} />);

    expect(screen.queryByText('withdrawal.pending')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'withdrawal.reject' })).not.toBeInTheDocument();
    expect(screen.getByText('withdrawal.status.received')).toBeInTheDocument();
  });

  it('labels the status by whether the plan still grants access, not by the stored status', () => {
    withData({
      requests: [],
      quotes: [],
      subs: [
        { ...SUB, _id: 'sub_live', expiresAt: Date.now() + 10 * DAY },
        { ...SUB, _id: 'sub_lapsed', expiresAt: Date.now() - DAY },
      ],
    });
    render(<UserBillingSection userId={'u1' as never} />);

    expect(screen.getByText(/statusLabels\.active/)).toBeInTheDocument();
    expect(screen.getByText(/statusLabels\.expired/)).toBeInTheDocument();
  });
});
