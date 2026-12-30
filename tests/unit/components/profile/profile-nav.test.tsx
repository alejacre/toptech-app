import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseQuery } from '../../../mocks/convex';
import { BADGES } from '@/lib/constants/badges';

const mocks = vi.hoisted(() => ({
  pathname: '/profile',
  user: { name: 'Ana Pérez', email: 'ana@example.com' } as { name?: string; email?: string } | null,
}));
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => ({ user: mocks.user }) }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => mocks.pathname,
}));
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string, values?: Record<string, unknown>) =>
    `${namespace}.${key}${values ? JSON.stringify(values) : ''}`,
}));

import { ProfileNav } from '@/app/[locale]/(app)/profile/_components/profile-nav';

function withQueries(results: Record<string, unknown>) {
  mockUseQuery.mockImplementation((ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === 'skip' ? undefined : results[getFunctionName(ref)],
  );
}

const ROWS = ['plan', 'professional', 'progress', 'personal', 'privacy', 'account'];

describe('ProfileNav', () => {
  beforeEach(() => {
    mocks.pathname = '/profile';
    mocks.user = { name: 'Ana Pérez', email: 'ana@example.com' };
  });

  it('links one row per subpage, in two groups', () => {
    withQueries({});
    render(<ProfileNav />);

    const nav = screen.getByRole('navigation', { name: 'pages.profile.nav.label' });
    const groups = within(nav).getAllByRole('list');
    expect(groups.map((group) => within(group).getAllByRole('link').length)).toEqual([3, 3]);
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(ROWS.map((row) => `/profile/${row}`));
  });

  it('shows the plan, the professional role and earned badges on their rows, and no sessions row', () => {
    withQueries({
      'billing:getMyBillingProfile': { entitlements: { planCode: 'elite_3m_500', status: 'active' } },
      'onboarding:getMyProfile': { summary: 'x', structuredProfile: { targetRole: 'Data Analyst' } },
      'achievements:getUserBadges': [
        { badgeId: BADGES[0].id, unlockedAt: 1 },
        { badgeId: BADGES[1].id, unlockedAt: 2 },
      ],
    });
    render(<ProfileNav />);

    const row = (name: string) => screen.getByRole('link', { name: new RegExp(`nav\\.${name}`) });
    expect(row('plan')).toHaveTextContent('pages.profile.billing.planNames.elite_3m_500');
    expect(row('professional')).toHaveTextContent('Data Analyst');
    expect(row('progress')).toHaveTextContent(`badges.count{"earned":2,"total":${BADGES.length}}`);
    expect(screen.queryByRole('link', { name: /nav\.sessions/ })).not.toBeInTheDocument();
    expect(row('personal')).toHaveTextContent('Ana Pérez');
  });

  it('says what is missing for a free account without a profile', () => {
    withQueries({
      'billing:getMyBillingProfile': null,
      'onboarding:getMyProfile': null,
      'achievements:getUserBadges': [],
    });
    render(<ProfileNav />);

    const row = (name: string) => screen.getByRole('link', { name: new RegExp(`nav\\.${name}`) });
    expect(row('plan')).toHaveTextContent('pages.profile.billing.planNames.free');
    expect(row('professional')).toHaveTextContent('pages.profile.nav.professionalEmpty');
  });

  it('marks the open subpage as current', () => {
    mocks.pathname = '/profile/privacy';
    withQueries({});
    render(<ProfileNav />);

    expect(screen.getByRole('link', { name: /nav\.privacy/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: /nav\.plan/ })).not.toHaveAttribute('aria-current');
  });

  it('loads nothing before the user is known', () => {
    mocks.user = null;
    withQueries({ 'billing:getMyBillingProfile': { entitlements: { planCode: 'elite_3m_500', status: 'active' } } });
    render(<ProfileNav />);

    expect(screen.getByRole('link', { name: /nav\.plan/ })).toHaveTextContent(/^pages\.profile\.nav\.plan$/);
  });
});
