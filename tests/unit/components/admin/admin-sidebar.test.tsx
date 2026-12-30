import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/admin/enterprise' }));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => nav.pathname,
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light', setTheme: vi.fn(), theme: 'light' }) }));
vi.mock('@/components/theme/theme-toggle', () => ({ ThemeToggleDesktop: () => null }));

import { AdminSidebar } from '@/components/admin/admin-sidebar';

beforeEach(() => {
  nav.pathname = '/admin/enterprise';
});

function mainNav() {
  return screen.getByRole('navigation', { name: 'sidebarLabel' });
}

describe('AdminSidebar', () => {
  it('lists the five sections in order', () => {
    render(<AdminSidebar onLogout={vi.fn()} badges={{}} />);

    expect(
      within(mainNav())
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/admin', '/admin/leads', '/admin/users', '/admin/newsletter', '/admin/reports']);
  });

  it('marks the section of the current tab', () => {
    render(<AdminSidebar onLogout={vi.fn()} badges={{}} />);

    expect(within(mainNav()).getByRole('link', { name: 'sections.leads' })).toHaveAttribute('aria-current', 'page');
    expect(within(mainNav()).getByRole('link', { name: 'sections.dashboard' })).not.toHaveAttribute('aria-current');
  });

  it('keeps only the way back in the footer: there is no settings page', () => {
    render(<AdminSidebar onLogout={vi.fn()} badges={{}} />);

    expect(screen.queryByRole('link', { name: 'settings' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'back' })).toBeInTheDocument();
  });

  it('shows pending counts on Leads, Usuarios and Reportes', () => {
    render(<AdminSidebar onLogout={vi.fn()} badges={{ leads: 2, users: 5, reports: 0 }} />);

    expect(within(mainNav()).getByRole('link', { name: 'sections.leads, pending' })).toHaveTextContent('2');
    expect(within(mainNav()).getByRole('link', { name: 'sections.users, pending' })).toHaveTextContent('5');
    expect(within(mainNav()).getByRole('link', { name: 'sections.reports' })).toBeInTheDocument();
  });
});
