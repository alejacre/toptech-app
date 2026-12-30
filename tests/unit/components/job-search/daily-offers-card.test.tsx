import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({ decide: vi.fn(), today: undefined as unknown }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

import { DailyOffersCard } from '@/components/job-search/daily-offers-card';

const offer = (id: string, overrides: Record<string, unknown> = {}) => ({
  _id: id,
  company: `Company ${id}`,
  title: 'Customer Success Manager',
  location: 'Madrid, Spain',
  workMode: 'hybrid',
  applyUrl: `https://jobs.lever.co/acme/${id}`,
  score: 80,
  matchedRole: 'Customer Success Manager',
  matchedKeywords: ['HubSpot'],
  status: 'proposed',
  ...overrides,
});

beforeEach(() => {
  mocks.decide.mockReset().mockResolvedValue({ jobApplicationId: 'job_1' });
  mockUseQuery.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'dailyOffers:listToday' ? mocks.today : undefined) as never);
  mockUseMutation.mockImplementation((() => mocks.decide) as never);
});

describe('DailyOffersCard', () => {
  it('renders nothing when the feature is off or the user is signed out', () => {
    mocks.today = { enabled: false };
    const { container, rerender } = render(<DailyOffersCard uiEnabled />);
    expect(container).toBeEmptyDOMElement();
    mocks.today = null;
    rerender(<DailyOffersCard uiEnabled />);
    expect(container).toBeEmptyDOMElement();
  });

  it('does not subscribe or render while the frontend flag is off', () => {
    mocks.today = { enabled: true, day: '2026-10-21', hasTargetRoles: true, offers: [offer('a')] };
    const { container } = render(<DailyOffersCard uiEnabled={false} />);
    expect(container).toBeEmptyDOMElement();
    expect(mockUseQuery).toHaveBeenCalledWith(expect.anything(), 'skip');
  });

  it('asks for target roles first when the user has none', () => {
    mocks.today = { enabled: true, day: null, hasTargetRoles: false, offers: [] };
    render(<DailyOffersCard uiEnabled />);
    expect(screen.getByText('noRoles')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'noRolesCta' })).toHaveAttribute('href', '/self-mapping');
  });

  it('says the first offers arrive tomorrow when none were proposed yet', () => {
    mocks.today = { enabled: true, day: null, hasTargetRoles: true, offers: [] };
    render(<DailyOffersCard uiEnabled />);
    expect(screen.getByText('firstTomorrow')).toBeInTheDocument();
  });

  it('lists each offer with the employer link, opened in a new tab', () => {
    mocks.today = { enabled: true, day: '2026-10-21', hasTargetRoles: true, offers: [offer('a'), offer('b')] };
    render(<DailyOffersCard uiEnabled />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const link = within(items[0]).getByRole('link', { name: /viewOffer/ });
    expect(link).toHaveAttribute('href', 'https://jobs.lever.co/acme/a');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    for (const fact of ['Company a', 'Madrid, Spain', 'workMode.hybrid']) {
      expect(within(items[0]).getByText(fact)).toBeInTheDocument();
    }
    expect(within(items[0]).getByText(/^matchesKeywords/)).toHaveTextContent('HubSpot');
  });

  it('approves one offer at a time', async () => {
    mocks.today = { enabled: true, day: '2026-10-21', hasTargetRoles: true, offers: [offer('a'), offer('b')] };
    render(<DailyOffersCard uiEnabled />);
    const [first] = screen.getAllByRole('listitem');
    await userEvent.click(within(first).getByRole('button', { name: 'approve' }));
    expect(mocks.decide).toHaveBeenCalledTimes(1);
    expect(mocks.decide).toHaveBeenCalledWith({ pickId: 'a', decision: 'approve' });
  });

  // The next-step card above owns the only filled button on /job-search.
  it.each(['summary', 'full'] as const)('keeps every %s action secondary', (variant) => {
    mocks.today = { enabled: true, day: '2026-10-21', hasTargetRoles: true, offers: [offer('a'), offer('b')] };
    const { unmount } = render(<DailyOffersCard uiEnabled variant={variant} />);
    for (const action of [...screen.getAllByRole('button'), ...screen.getAllByRole('link')]) {
      expect(action, action.textContent ?? '').not.toHaveClass('bg-accent');
    }
    unmount();
    mocks.today = { enabled: true, day: null, hasTargetRoles: false, offers: [] };
    render(<DailyOffersCard uiEnabled variant={variant} />);
    expect(screen.getByRole('link', { name: /noRolesCta/ })).not.toHaveClass('bg-accent');
  });

  it('discarding asks why and sends the chosen reason', async () => {
    mocks.today = { enabled: true, day: '2026-10-21', hasTargetRoles: true, offers: [offer('a')] };
    render(<DailyOffersCard uiEnabled />);
    await userEvent.click(screen.getByRole('button', { name: 'discard' }));
    expect(mocks.decide).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'reasons.company' }));
    expect(mocks.decide).toHaveBeenCalledWith({ pickId: 'a', decision: 'discard', reason: 'company' });
  });

  it('shows an error and lets the user retry when saving fails', async () => {
    mocks.today = { enabled: true, day: '2026-10-21', hasTargetRoles: true, offers: [offer('a')] };
    mocks.decide.mockRejectedValueOnce(new Error('network'));
    render(<DailyOffersCard uiEnabled />);
    await userEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('error');
    expect(screen.getByRole('button', { name: 'approve' })).toBeEnabled();
  });

  it('shows decided offers with their outcome and no actions', () => {
    mocks.today = {
      enabled: true,
      day: '2026-10-21',
      hasTargetRoles: true,
      offers: [
        offer('a', { status: 'approved', jobApplicationId: 'job_1' }),
        offer('b', { status: 'discarded', discardReason: 'role' }),
      ],
    };
    render(<DailyOffersCard uiEnabled />);
    const [approved, discarded] = screen.getAllByRole('listitem');
    expect(within(approved).getByRole('link', { name: 'savedLink' })).toHaveAttribute('href', '/applications/job_1');
    expect(within(approved).queryByRole('button', { name: 'approve' })).toBeNull();
    expect(within(discarded).getByText('discarded')).toBeInTheDocument();
  });

  it('on the home shows only the next undecided offer and links to all of them', async () => {
    mocks.today = {
      enabled: true,
      day: '2026-10-21',
      hasTargetRoles: true,
      offers: [offer('a', { status: 'approved', jobApplicationId: 'job_1' }), offer('b'), offer('c')],
    };
    render(<DailyOffersCard uiEnabled variant="summary" />);
    const [only, ...rest] = screen.getAllByRole('listitem');
    expect(rest).toHaveLength(0);
    expect(within(only).getByRole('link', { name: /viewOffer/ })).toHaveAttribute(
      'href',
      'https://jobs.lever.co/acme/b',
    );
    expect(screen.getByRole('link', { name: /viewAll/ })).toHaveAttribute('href', '/job-search/offers');
    expect(screen.getByText(/^decided/)).toHaveTextContent('"done":1');
    expect(screen.queryByText('subtitle')).not.toBeInTheDocument();
    await userEvent.click(within(only).getByRole('button', { name: 'approve' }));
    expect(mocks.decide).toHaveBeenCalledWith({ pickId: 'b', decision: 'approve' });
  });

  it('on the home says every offer is decided once none is left', () => {
    mocks.today = {
      enabled: true,
      day: '2026-10-21',
      hasTargetRoles: true,
      offers: [offer('a', { status: 'discarded', discardReason: 'role' })],
    };
    render(<DailyOffersCard uiEnabled variant="summary" />);
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(screen.getByText('allDecided')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /viewAll/ })).toHaveAttribute('href', '/job-search/offers');
  });

  // The decided offer used to vanish and the next one's buttons took its place
  // under the finger, so a second tap saved another offer by accident.
  it('on the home keeps the saved offer with its result until the user moves on', async () => {
    const day = { enabled: true, day: '2026-10-21', hasTargetRoles: true };
    mocks.today = { ...day, offers: [offer('b'), offer('c')] };
    mocks.decide.mockImplementation(async () => {
      mocks.today = { ...day, offers: [offer('b', { status: 'approved', jobApplicationId: 'job_1' }), offer('c')] };
      return { jobApplicationId: 'job_1' };
    });
    const { rerender } = render(<DailyOffersCard uiEnabled variant="summary" />);
    await userEvent.click(screen.getByRole('button', { name: 'approve' }));
    rerender(<DailyOffersCard uiEnabled variant="summary" />);

    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /viewOffer/ })).toHaveAttribute('href', 'https://jobs.lever.co/acme/b');
    expect(screen.getByRole('link', { name: 'savedLink' })).toHaveAttribute('href', '/applications/job_1');
    expect(screen.queryByRole('button', { name: 'approve' })).toBeNull();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('savedStatus');
    expect(status).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: /nextOffer/ }));
    expect(screen.getByRole('link', { name: /viewOffer/ })).toHaveAttribute('href', 'https://jobs.lever.co/acme/c');
    expect(screen.getByRole('button', { name: 'approve' })).toBeEnabled();
    // The button that had focus is gone: focus moves to the offer now shown.
    expect(screen.getByRole('listitem').closest('[tabindex="-1"]')).toHaveFocus();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(mocks.decide).toHaveBeenCalledTimes(1);
  });

  it('on the home keeps the last discarded offer and offers no next one', async () => {
    const day = { enabled: true, day: '2026-10-21', hasTargetRoles: true };
    mocks.today = { ...day, offers: [offer('a')] };
    mocks.decide.mockImplementation(async () => {
      mocks.today = { ...day, offers: [offer('a', { status: 'discarded', discardReason: 'company' })] };
      return null;
    });
    const { rerender } = render(<DailyOffersCard uiEnabled variant="summary" />);
    await userEvent.click(screen.getByRole('button', { name: 'discard' }));
    await userEvent.click(screen.getByRole('button', { name: 'reasons.company' }));
    rerender(<DailyOffersCard uiEnabled variant="summary" />);

    expect(within(screen.getByRole('listitem')).getByText('discarded')).toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('discardedStatus');
    expect(status).toHaveFocus();
    expect(screen.queryByText('allDecided')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /nextOffer/ })).toBeNull();
  });
});
