import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/admin/users' }));

// The locale-aware pathname: next-intl strips the /en, /fr, /it prefix.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => nav.pathname,
}));

import { MobileNav, MobileTopBar } from '@/components/admin/mobile-nav-variants';

beforeEach(() => {
  nav.pathname = '/admin/users';
});

function tabBar() {
  return screen.getByRole('navigation', { name: 'mobileLabel' });
}

describe('admin MobileNav', () => {
  it('shows the five sections with no "Más" sheet', () => {
    render(<MobileNav badges={{}} />);

    expect(
      within(tabBar())
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/admin', '/admin/leads', '/admin/users', '/admin/newsletter', '/admin/reports']);
    expect(within(tabBar()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('marks the active section as the current page', () => {
    render(<MobileNav badges={{}} />);

    expect(within(tabBar()).getByRole('link', { name: 'tabBar.users' })).toHaveAttribute('aria-current', 'page');
    expect(within(tabBar()).getByRole('link', { name: 'tabBar.dashboard' })).not.toHaveAttribute('aria-current');
  });

  it('keeps the section current on any of its tabs and nested pages', () => {
    nav.pathname = '/admin/newsletter/editor/abc';
    render(<MobileNav badges={{}} />);

    expect(within(tabBar()).getByRole('link', { name: 'tabBar.content' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows a pending count on a section and hides it at zero', () => {
    render(<MobileNav badges={{ leads: 3, users: 0, reports: 120 }} />);

    const leads = within(tabBar()).getByRole('link', { name: /tabBar\.leads/ });
    expect(leads).toHaveTextContent('3');
    expect(leads).toHaveAccessibleName('tabBar.leads, pending');
    expect(within(tabBar()).getByRole('link', { name: 'tabBar.users' })).toBeInTheDocument();
    expect(within(tabBar()).getByRole('link', { name: /tabBar\.reports/ })).toHaveTextContent('99+');
    expect(within(tabBar()).getByRole('link', { name: /tabBar\.reports/ })).toHaveAccessibleName(
      'tabBar.reports, pendingMany',
    );
  });
});

describe('admin MobileTopBar', () => {
  it('has no settings gear: there is no settings page', () => {
    render(<MobileTopBar onLogout={vi.fn()} />);

    expect(screen.queryByRole('link', { name: 'settings' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('links to the site next to the way back, as a real link that opens a new tab', () => {
    render(<MobileTopBar onLogout={vi.fn()} />);

    const site = screen.getByRole('link', { name: 'goToSite' });
    expect(site).toHaveAttribute('href', '/');
    expect(site).toHaveAttribute('target', '_blank');
    expect(site).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('leaves the admin', async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    render(<MobileTopBar onLogout={onLogout} />);

    await user.click(screen.getByRole('button', { name: 'back' }));

    expect(onLogout).toHaveBeenCalledOnce();
  });
});
