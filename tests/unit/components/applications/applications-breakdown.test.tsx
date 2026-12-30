import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}${JSON.stringify(params)}` : key,
  useFormatter: () => ({ dateTime: (ts: number) => `d${ts}` }),
}));
const push = vi.hoisted(() => vi.fn());
vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ApplicationsBreakdown } from '@/components/applications/applications-breakdown';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const due = now + 3 * DAY;

const jobs = [
  {
    _id: 'a',
    company: 'Acme',
    role: 'Analyst',
    status: 'interviewing',
    channel: 'referral',
    referral: true,
    appliedAt: now - 10 * DAY,
    lastInteractionAt: now - 2 * DAY,
    nextAction: 'Preparar caso',
    nextActionDueAt: due,
  },
  { _id: 'b', company: 'Beta', role: 'Analyst', status: 'applied', channel: 'easy_apply', appliedAt: now - 12 * DAY },
  { _id: 'c', company: 'Gamma', role: 'Analyst', status: 'saved' },
] as never;

describe('ApplicationsBreakdown', () => {
  it('shows the funnel per channel with the share that reached an interview', () => {
    render(<ApplicationsBreakdown jobs={jobs} />);
    const funnel = screen.getByRole('table', { name: 'funnel.title' });
    const referral = within(funnel).getByRole('row', { name: /channels.referral/ });
    expect(
      within(referral)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['channels.referral', '1', '1', '1', '0', '100 %']);
    const total = within(funnel).getByRole('row', { name: /funnel.total/ });
    expect(within(total).getAllByRole('cell').at(-1)?.textContent).toBe('50 %');
  });

  it('lists every application with status, channel, referral, days without contact and next action', () => {
    render(<ApplicationsBreakdown jobs={jobs} />);
    const list = screen.getByRole('table', { name: 'list.title' });
    const acme = within(list).getByRole('row', { name: /Acme/ });
    const cells = within(acme)
      .getAllByRole('cell')
      .map((c) => c.textContent);
    expect(cells).toEqual([
      'AcmeAnalyst',
      'status.interviewing',
      'channels.referral',
      'yes',
      'days{"count":2}',
      `Preparar casodueOn{"date":"d${due}"}`,
    ]);
    expect(within(acme).getByRole('link', { name: /Acme/ })).toHaveAttribute('href', '/applications?job=a');
    const gamma = within(list).getByRole('row', { name: /Gamma/ });
    expect(within(gamma).getAllByRole('cell')[4].textContent).toBe('noData');
  });

  it('opens the application from anywhere on its row, leaving the link its own clicks', () => {
    render(<ApplicationsBreakdown jobs={jobs} />);
    const acme = within(screen.getByRole('table', { name: 'list.title' })).getByRole('row', { name: /Acme/ });
    fireEvent.click(within(acme).getByText('Preparar caso'));
    expect(push).toHaveBeenCalledExactlyOnceWith('/applications?job=a');
    fireEvent.click(within(acme).getByRole('link', { name: /Acme/ }));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('explains the empty funnel when nothing has been sent yet', () => {
    render(
      <ApplicationsBreakdown jobs={[{ _id: 'c', company: 'Gamma', role: 'Analyst', status: 'saved' }] as never} />,
    );
    expect(screen.getByText('funnel.empty')).toBeInTheDocument();
  });
});
