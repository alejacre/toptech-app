import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  entitlements: undefined as unknown,
  setTheme: vi.fn(),
  signOut: vi.fn(),
}));

const { mockTimedLicense } = vi.hoisted(() => ({ mockTimedLicense: vi.fn(() => null as unknown) }));
vi.mock('framer-motion', () => {
  const stripMotionProps = (props: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(props).filter(
        ([key]) => !['initial', 'animate', 'exit', 'transition', 'variants', 'layoutId'].includes(key),
      ),
    );
  return {
    m: new Proxy(
      {},
      {
        get: (_target, tag: string) =>
          function MotionStub({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) {
            return React.createElement(tag, stripMotionProps(props), children);
          },
      },
    ),
    AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
  };
});

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => '/roadmap',
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'light', resolvedTheme: 'light', setTheme: mocks.setTheme }),
}));

vi.mock('@convex-dev/auth/react', () => ({
  useAuthActions: () => ({ signOut: mocks.signOut }),
}));

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({
    isLoading: false,
    isAuthenticated: true,
    user: { _id: 'user-1', name: 'Test User', email: 'test@example.com' },
  }),
}));

vi.mock('@/hooks/use-timed-license', () => ({ useTimedLicense: () => mockTimedLicense() }));
vi.mock('@/lib/contexts/journey-progress', () => ({
  useJourneyProgress: () => ({ completedTools: ['cvRoast'] }),
}));
vi.mock('@/hooks/use-entitlements', () => ({
  useEntitlements: () => mocks.entitlements,
}));

// ProfileAvatar talks to Convex directly; the shell tests only care about the plan surfaces.
vi.mock('@/components/shared/profile-avatar', () => ({
  ProfileAvatar: ({ name }: { name?: string }) => <span aria-hidden="true">{name?.[0]}</span>,
}));

import { MobileSidebarDrawer } from '@/components/shell/mobile-sidebar-drawer';

const freeUser = {
  planCode: 'free',
  status: 'none',
  remainingByFeature: {
    cvRoast: 1,
    salary: 0,
    linkedin: 1,
    mockInterview: 1,
    coverLetter: 1,
    resumeBuilder: 1,
    jobFit: 1,
  },
};

const eliteUser = {
  planCode: 'elite_6m_1500',
  status: 'active',
  remainingByFeature: {
    cvRoast: 7,
    salary: 0,
    linkedin: null,
    mockInterview: 2,
    coverLetter: 2,
    resumeBuilder: 2,
    jobFit: 2,
  },
};

function renderDrawer() {
  return render(<MobileSidebarDrawer open onOpenChange={vi.fn()} />);
}

describe('MobileSidebarDrawer plan visibility', () => {
  beforeEach(() => {
    mocks.entitlements = freeUser;
  });

  it('shows the plan badge with an Upgrade CTA to /pricing for a free user', () => {
    renderDrawer();

    expect(screen.getByText('free')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /upgrade/ })).toHaveAttribute('href', '/pricing');
  });

  it('does not offer Upgrade to an active paid user', () => {
    mocks.entitlements = eliteUser;
    renderDrawer();

    expect(screen.getByText('elite_6m_1500')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-status-chip')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /upgrade/ })).not.toBeInTheDocument();
  });

  it('checks the tools already used, and only those', () => {
    renderDrawer();
    expect(
      within(screen.getByRole('link', { name: /links\.cvRoast/ })).getByTestId('nav-completed'),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('nav-completed')).toHaveLength(1);
  });

  it('shows remaining uses per tool and a lock once a tool is exhausted', () => {
    mocks.entitlements = eliteUser;
    renderDrawer();

    const cvRoast = screen.getByRole('link', { name: /links\.cvRoast/ });
    expect(within(cvRoast).getByTestId('nav-remaining')).toHaveTextContent('7');

    const salary = screen.getByRole('link', { name: /links\.salary/ });
    expect(within(salary).getByTestId('nav-remaining-lock')).toBeInTheDocument();
    expect(within(salary).getByText('exhausted')).toHaveClass('sr-only');

    // Unlimited (null) and unmetered items carry no counter.
    const brandBoost = screen.getByRole('link', { name: /links\.brandBoost/ });
    expect(within(brandBoost).queryByTestId('nav-remaining')).not.toBeInTheDocument();
    const resources = screen.getByRole('link', { name: /links\.resources/ });
    expect(within(resources).queryByTestId('nav-remaining')).not.toBeInTheDocument();
  });

  it('renders a skeleton and no counters while entitlements load', () => {
    mocks.entitlements = undefined;
    renderDrawer();

    expect(screen.getByTestId('plan-badge-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /upgrade/ })).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('nav-remaining')).toHaveLength(0);
  });

  it('exposes the theme switch in the user section', () => {
    renderDrawer();

    const options = screen.getAllByRole('button', { name: 'switchTo' });
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('aria-pressed', 'true');
  });
});
