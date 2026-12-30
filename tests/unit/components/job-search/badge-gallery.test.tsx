import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../../mocks/convex';
import { BADGES } from '@/lib/constants/badges';

const mocks = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ dateTime: () => '1 oct 2026' }),
}));

import { BadgeGallery } from '@/components/job-search/badge-gallery';

describe('BadgeGallery', () => {
  beforeEach(() => mocks.track.mockClear());

  it('lists earned badges with their date first and folds the pending ones with how to earn them', () => {
    mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: 1 }]);
    render(<BadgeGallery />);

    const earned = screen.getByRole('list', { name: 'earnedTitle' });
    expect(within(earned).getAllByRole('listitem')).toHaveLength(1);
    expect(within(earned).getByRole('listitem', { name: 'earnedLabel' })).toHaveTextContent('earnedOn');

    const folded = screen.getByText('pendingTitle', { selector: 'summary' }).closest('details')!;
    expect(folded).not.toHaveAttribute('open');
    const pending = within(folded).getByRole('list', { name: 'pendingTitle', hidden: true });
    const locked = within(pending).getAllByRole('listitem', { name: 'lockedLabel', hidden: true });
    expect(locked).toHaveLength(BADGES.length - 1);
    expect(locked[0]).toHaveTextContent('description');
  });

  it('opens the pending badges while none is earned', () => {
    mockUseQuery.mockReturnValue([]);
    render(<BadgeGallery />);

    expect(screen.getByText('noneEarned')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'earnedTitle' })).not.toBeInTheDocument();
    const folded = screen.getByText('pendingTitle', { selector: 'summary' }).closest('details')!;
    expect(folded).toHaveAttribute('open');
    expect(within(folded).getAllByRole('listitem', { name: 'lockedLabel' })).toHaveLength(BADGES.length);
  });

  it('tracks one badge_viewed per mount once badges load', () => {
    mockUseQuery.mockReturnValue(undefined);
    const { rerender } = render(<BadgeGallery surface="home" />);
    expect(mocks.track).not.toHaveBeenCalled();

    mockUseQuery.mockReturnValue([]);
    rerender(<BadgeGallery surface="home" />);
    rerender(<BadgeGallery surface="home" />);
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('badge_viewed', { surface: 'home', badge: 'gallery', count: 0 });
  });

  it('has a translated name and description for every badge in every locale', async () => {
    const { readFileSync } = await import('fs');
    for (const locale of ['es', 'en', 'fr', 'it']) {
      const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf-8'));
      for (const badge of BADGES) {
        expect(messages.badges.items[badge.id]?.name, `${locale} ${badge.id}`).toBeTruthy();
        expect(messages.badges.items[badge.id]?.description, `${locale} ${badge.id}`).toBeTruthy();
      }
    }
  });
});
