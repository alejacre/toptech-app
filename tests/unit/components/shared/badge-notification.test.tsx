import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

const { mockUseQuery, auth, page } = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
  auth: { isAuthenticated: true },
  page: { path: '/job-search' },
}));

vi.mock('@/i18n/navigation', () => ({
  usePathname: () => page.path,
  Link: ({ children, ...props }: React.ComponentProps<'a'>) => <a {...props}>{children}</a>,
}));

vi.mock('convex/react', () => ({ useQuery: mockUseQuery, useConvexAuth: () => auth }));
vi.mock('../../../../convex/_generated/api', () => ({
  api: { achievements: { getUserBadges: 'achievements:getUserBadges' } },
}));

type MotionProps = React.PropsWithChildren<Record<string, unknown>>;
vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: MotionProps) => {
      const domProps = Object.fromEntries(
        Object.entries(props).filter(([k]) => !['initial', 'animate', 'exit', 'transition'].includes(k)),
      );
      return <div {...domProps}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

// The toast is one sentence, so the message shows the badge it names.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { name?: string }) => (values?.name ? `${key}: ${values.name}` : key),
}));

import { BadgeNotification } from '@/components/shared/badge-notification';

const LAST_BADGE_TS_KEY = 'toptech-last-badge-ts';
const UNLOCKED_AT = 1_700_000_000_000;

describe('BadgeNotification', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: 1 }),
    );
    mockUseQuery.mockReset();
    auth.isAuthenticated = true;
    page.path = '/job-search';
  });

  it('holds no badge subscription for a guest', () => {
    auth.isAuthenticated = false;
    mockUseQuery.mockReturnValue(undefined);
    render(<BadgeNotification />);
    expect(mockUseQuery).toHaveBeenCalledWith('achievements:getUserBadges', 'skip');
  });

  it.each(['/admin', '/admin/users', '/organizations/abc'])(
    'stays out of %s without marking the badge seen',
    (path) => {
      page.path = path;
      mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: UNLOCKED_AT }]);
      render(<BadgeNotification />);
      expect(screen.queryByText('unlocked: items.first_roast.name')).not.toBeInTheDocument();
      expect(localStorage.getItem(LAST_BADGE_TS_KEY)).toBeNull();
    },
  );

  it('waits until the cookie banner is answered, without marking the badge seen', () => {
    localStorage.removeItem('toptech-cookie-consent');
    mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: UNLOCKED_AT }]);
    render(<BadgeNotification />);

    expect(screen.queryByText('unlocked: items.first_roast.name')).not.toBeInTheDocument();
    expect(localStorage.getItem(LAST_BADGE_TS_KEY)).toBeNull();

    act(() => {
      localStorage.setItem(
        'toptech-cookie-consent',
        JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: 1 }),
      );
      window.dispatchEvent(new CustomEvent('cookie-consent-changed'));
    });
    expect(screen.getByText('unlocked: items.first_roast.name')).toBeInTheDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces a badge newer than the last seen one and persists it as seen right away', () => {
    mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: UNLOCKED_AT }]);
    render(<BadgeNotification />);

    expect(screen.getByText('unlocked: items.first_roast.name')).toBeInTheDocument();
    // The toast is no longer the only place a badge shows: it links to the gallery.
    expect(screen.getByRole('link', { name: 'viewAll' })).toHaveAttribute('href', '/profile/progress');
    // A reload during the toast must not announce the same badge again.
    expect(localStorage.getItem(LAST_BADGE_TS_KEY)).toBe(String(UNLOCKED_AT));

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.queryByText('unlocked: items.first_roast.name')).not.toBeInTheDocument();
  });

  it('stays above the bottom tab bar until the desktop layout, where the bar is hidden', () => {
    mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: UNLOCKED_AT }]);
    render(<BadgeNotification />);

    const toast = screen.getByText('unlocked: items.first_roast.name').closest('.fixed');
    // The tab bar is `lg:hidden`: an `sm:` reset would drop the toast onto it on tablets.
    expect(toast).toHaveClass('lg:bottom-6');
    expect(toast?.className).not.toMatch(/\bsm:bottom-/);
  });

  it('stays silent for badges already seen on a previous visit', () => {
    localStorage.setItem(LAST_BADGE_TS_KEY, String(UNLOCKED_AT));
    mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: UNLOCKED_AT }]);
    render(<BadgeNotification />);
    expect(screen.queryByText('unlocked: items.first_roast.name')).not.toBeInTheDocument();
  });

  it('closes on dismiss and shows the next badge when a newer one unlocks', () => {
    mockUseQuery.mockReturnValue([{ badgeId: 'first_roast', unlockedAt: UNLOCKED_AT }]);
    const { rerender } = render(<BadgeNotification />);

    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(screen.queryByText('unlocked: items.first_roast.name')).not.toBeInTheDocument();

    mockUseQuery.mockReturnValue([
      { badgeId: 'first_roast', unlockedAt: UNLOCKED_AT },
      { badgeId: 'score_80', unlockedAt: UNLOCKED_AT + 1 },
    ]);
    rerender(<BadgeNotification />);
    expect(screen.getByText('unlocked: items.score_80.name')).toBeInTheDocument();
    expect(localStorage.getItem(LAST_BADGE_TS_KEY)).toBe(String(UNLOCKED_AT + 1));
  });
});
