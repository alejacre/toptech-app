import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({ track: vi.fn(), dismiss: vi.fn(() => Promise.resolve(null)) }));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));

import { NextActionCard } from '@/components/job-search/next-action-card';

const tailor = {
  key: 'tailorCv:j1',
  kind: 'tailorCv',
  href: '/resume-builder?jobId=j1',
  job: { id: 'j1', company: 'Glovo', role: 'Frontend' },
  params: { score: 51 },
  minutes: 3,
};

describe('NextActionCard', () => {
  beforeEach(() => {
    mocks.track.mockClear();
    mocks.dismiss.mockClear();
    mockUseMutation.mockReturnValue(mocks.dismiss as never);
  });

  it('shows a skeleton while loading and nothing when signed out', () => {
    mockUseQuery.mockReturnValue(undefined);
    const { container, rerender } = render(<NextActionCard />);
    expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
    mockUseQuery.mockReturnValue(null);
    rerender(<NextActionCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it('links to the exact tool with its context and tracks shown/clicked once per action', async () => {
    mockUseQuery.mockReturnValue(tailor);
    const user = userEvent.setup();
    const { rerender } = render(<NextActionCard />);

    expect(screen.getByRole('heading', { name: 'tailorCv.title' })).toBeInTheDocument();
    // The roast score variant of the copy.
    expect(screen.getByText('tailorCv.bodyScore')).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: 'tailorCv.cta' });
    expect(cta).toHaveAttribute('href', '/resume-builder?jobId=j1');

    rerender(<NextActionCard />);
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('next_action_shown', { kind: 'tailorCv' });

    await user.click(cta);
    expect(mocks.track).toHaveBeenCalledWith('next_action_clicked', { kind: 'tailorCv' });
  });

  it('dismisses the shown action with "Ya lo hice"', async () => {
    mockUseQuery.mockReturnValue(tailor);
    const user = userEvent.setup();
    render(<NextActionCard />);

    await user.click(screen.getByRole('button', { name: 'done' }));
    expect(mocks.dismiss).toHaveBeenCalledWith({ key: 'tailorCv:j1' });
    await vi.waitFor(() =>
      expect(mocks.track).toHaveBeenCalledWith(
        'next_action_completed',
        { kind: 'tailorCv', source: 'dismiss' },
        { persist: false },
      ),
    );
  });

  it('says so when the dismiss fails, and does not count it as completed', async () => {
    mocks.dismiss.mockRejectedValueOnce(new Error('offline') as never);
    mockUseQuery.mockReturnValue(tailor);
    const user = userEvent.setup();
    render(<NextActionCard />);

    await user.click(screen.getByRole('button', { name: 'done' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('generic');
    expect(mocks.track).not.toHaveBeenCalledWith('next_action_completed', expect.anything(), expect.anything());
    expect(screen.getByRole('button', { name: 'done' })).toBeEnabled();
  });

  it('never offers "Ya lo hice" on the add-another-offer fallback', () => {
    mockUseQuery.mockReturnValue({ ...tailor, key: 'anotherApplication', kind: 'anotherApplication', job: undefined });
    render(<NextActionCard />);
    expect(screen.queryByRole('button', { name: 'done' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'anotherApplication.cta' })).toBeInTheDocument();
  });
});
