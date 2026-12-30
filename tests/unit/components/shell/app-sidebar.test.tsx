import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  entitlements: undefined as unknown,
  pathname: '/roadmap',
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

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} {...props} />
  ),
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => mocks.pathname,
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

vi.mock('@/components/shell/use-application-count', () => ({
  useApplicationCount: () => 3,
}));

import { AppSidebar } from '@/components/shell/app-sidebar';
import { NAV_CATEGORIES } from '@/lib/tool-catalogue';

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

const proUser = {
  planCode: 'pro_3m_150',
  status: 'active',
  remainingByFeature: {
    cvRoast: 3,
    salary: 0,
    linkedin: null,
    mockInterview: 4,
    coverLetter: 4,
    resumeBuilder: 4,
    jobFit: 4,
  },
};

async function openAvatarMenu() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Test' }));
  return user;
}

describe('AppSidebar plan visibility', () => {
  beforeEach(() => {
    mocks.entitlements = freeUser;
  });

  afterEach(() => {
    localStorage.removeItem('app-sidebar-collapsed');
  });

  it('shows the plan badge with an Upgrade CTA to /pricing for a free user', () => {
    render(<AppSidebar />);

    expect(screen.getByText('free')).toBeInTheDocument();
    const upgradeLinks = screen.getAllByRole('link', { name: /upgrade/ });
    expect(upgradeLinks.length).toBeGreaterThan(0);
    for (const link of upgradeLinks) expect(link).toHaveAttribute('href', '/pricing');
  });

  it('adds an Upgrade item to the avatar dropdown for a free user', async () => {
    render(<AppSidebar />);
    await openAvatarMenu();

    expect(screen.getByRole('menuitem', { name: /upgrade/ })).toHaveAttribute('href', '/pricing');
  });

  it('shows the lapsed state and Upgrade when a subscription expired', () => {
    mocks.entitlements = { ...freeUser, status: 'expired' };
    render(<AppSidebar />);

    expect(screen.getByTestId('plan-status-chip')).toHaveTextContent('expired');
    expect(screen.getAllByRole('link', { name: /upgrade/ }).length).toBeGreaterThan(0);
  });

  it('hides every Upgrade CTA for an active paid user and shows no chip while the plan is active', async () => {
    mocks.entitlements = proUser;
    render(<AppSidebar />);

    expect(screen.getByText('pro_3m_150')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-status-chip')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /upgrade/ })).not.toBeInTheDocument();

    await openAvatarMenu();
    expect(screen.queryByRole('menuitem', { name: /upgrade/ })).not.toBeInTheDocument();
  });

  it('checks the tools already used, and only those', () => {
    render(<AppSidebar />);
    expect(
      within(screen.getByRole('link', { name: /links\.cvRoast/ })).getByTestId('nav-completed'),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('nav-completed')).toHaveLength(1);
  });

  it('shows remaining uses per tool, a lock at zero, and an infinity marker when uncapped', () => {
    mocks.entitlements = proUser;
    render(<AppSidebar />);

    const cvRoast = screen.getByRole('link', { name: /links\.cvRoast/ });
    const counter = within(cvRoast).getByTestId('nav-remaining');
    expect(counter).toHaveTextContent('3');
    expect(counter).toHaveClass('tabular-nums');

    const salary = screen.getByRole('link', { name: /links\.salary/ });
    expect(within(salary).getByTestId('nav-remaining-lock')).toBeInTheDocument();
    expect(within(salary).getByText('exhausted')).toHaveClass('sr-only');

    // An uncapped feature must not read as "no quota surface at all": the marker
    // keeps the row legible for unlimited accounts, which is what staff use.
    const brandBoost = screen.getByRole('link', { name: /links\.brandBoost/ });
    const unlimited = within(brandBoost).getByTestId('nav-remaining-unlimited');
    expect(unlimited).toHaveTextContent('∞');
    expect(within(brandBoost).getByText('unlimited')).toHaveClass('sr-only');

    // Unmetered destinations stay clean.
    const roadmap = screen.getByRole('link', { name: /links\.home/ });
    expect(within(roadmap).queryByTestId('nav-remaining')).not.toBeInTheDocument();
    expect(within(roadmap).queryByTestId('nav-remaining-unlimited')).not.toBeInTheDocument();
  });

  it('renders a skeleton and no counters or CTA while entitlements load', () => {
    mocks.entitlements = undefined;
    render(<AppSidebar />);

    expect(screen.getByTestId('plan-badge-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /upgrade/ })).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('nav-remaining')).toHaveLength(0);
    expect(screen.queryAllByTestId('nav-remaining-lock')).toHaveLength(0);
    expect(screen.queryAllByTestId('nav-remaining-unlimited')).toHaveLength(0);
  });

  it('collapses to an icon-only Upgrade link and hides nav counters', () => {
    localStorage.setItem('app-sidebar-collapsed', 'true');
    render(<AppSidebar />);

    const upgrade = screen.getByRole('link', { name: 'upgrade' });
    expect(upgrade).toHaveAttribute('href', '/pricing');
    expect(upgrade).toHaveAttribute('title', 'upgrade');
    expect(screen.queryByText('label')).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('nav-remaining')).toHaveLength(0);
    expect(screen.queryAllByTestId('nav-remaining-lock')).toHaveLength(0);
    expect(screen.queryAllByTestId('nav-remaining-unlimited')).toHaveLength(0);
  });

  it('exposes the theme switch inside the avatar dropdown and applies the chosen theme', async () => {
    render(<AppSidebar />);
    const user = await openAvatarMenu();

    const options = screen.getAllByRole('menuitemradio');
    expect(options).toHaveLength(3);
    expect(screen.getByRole('menuitemradio', { name: /light/ })).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('menuitemradio', { name: /dark/ }));
    expect(mocks.setTheme).toHaveBeenCalledWith('dark');
  });
});

describe('AppSidebar navigation', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.entitlements = undefined;
    mocks.pathname = '/roadmap';
  });

  it("tints the active tool row with the tool's colour and keeps other active rows neutral", () => {
    const { unmount } = render(<AppSidebar />);
    expect(screen.getByRole('link', { name: /links\.home/ })).toHaveClass('bg-secondary');
    unmount();

    mocks.pathname = '/cv-roast';
    render(<AppSidebar />);
    const cvRoast = screen.getByRole('link', { name: /links\.cvRoast/ });
    expect(cvRoast).toHaveClass('bg-accent/10');
    expect(cvRoast).not.toHaveClass('bg-secondary');
  });

  it('puts Candidaturas next to the home entry with its open count', () => {
    render(<AppSidebar />);

    const applications = screen.getByRole('link', { name: /links\.applications/ });
    expect(applications).toHaveAttribute('href', '/applications');
    expect(applications).toHaveTextContent('3');
    // The badge counts open applications only, so it says so; /applications lists closed ones too.
    expect(within(applications).getByTitle('links.applicationsOpen')).toHaveTextContent('3');
  });

  it('groups tools in the same phases as the progress strip, with no duplicate entries', () => {
    expect(NAV_CATEGORIES.map((category) => [category.labelKey, category.tools.map((tool) => tool.href)])).toEqual([
      ['phases.prepare', ['/cv-roast', '/resume-builder', '/self-mapping', '/brand-boost']],
      ['phases.execute', ['/salary', '/cover-letter']],
      ['phases.practice', ['/mock-interview', '/resources']],
    ]);
  });
});
