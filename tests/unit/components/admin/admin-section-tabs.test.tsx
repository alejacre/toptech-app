import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/admin/resources' }));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => nav.pathname,
}));

import { AdminSectionHeader, AdminSectionTabs } from '@/components/admin/admin-section-tabs';

beforeEach(() => {
  nav.pathname = '/admin/resources';
});

describe('AdminSectionTabs', () => {
  it('renders every tab of the section as a link, the current one marked', () => {
    render(<AdminSectionTabs section="content" />);
    const tabs = screen.getByRole('navigation', { name: 'tabsLabel' });

    expect(
      within(tabs)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['tabs.newsletter', '/admin/newsletter'],
      ['tabs.resources', '/admin/resources'],
      ['tabs.testimonials', '/admin/staff'],
    ]);
    expect(within(tabs).getByRole('link', { name: 'tabs.resources' })).toHaveAttribute('aria-current', 'page');
    expect(within(tabs).getByRole('link', { name: 'tabs.newsletter' })).not.toHaveAttribute('aria-current');
  });

  it('keeps a tab current under its nested routes', () => {
    nav.pathname = '/admin/newsletter/editor/abc';
    render(<AdminSectionTabs section="content" />);

    expect(screen.getByRole('link', { name: 'tabs.newsletter' })).toHaveAttribute('aria-current', 'page');
  });

  it('marks only the most specific tab when one tab is the parent path of another', () => {
    nav.pathname = '/admin/reports/errors';
    render(<AdminSectionTabs section="reports" />);

    expect(screen.getByRole('link', { name: 'tabs.errors' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'tabs.feedback' })).not.toHaveAttribute('aria-current');
  });

  it('keeps the parent tab current on its own path', () => {
    nav.pathname = '/admin/reports';
    render(<AdminSectionTabs section="reports" />);

    expect(screen.getByRole('link', { name: 'tabs.feedback' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'tabs.errors' })).not.toHaveAttribute('aria-current');
  });

  it('is reachable with the keyboard', async () => {
    const user = userEvent.setup();
    render(<AdminSectionTabs section="leads" />);

    await user.tab();
    expect(screen.getByRole('link', { name: 'tabs.diagnostic' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'tabs.enterprise' })).toHaveFocus();
  });
});

describe('AdminSectionHeader', () => {
  it('titles the page with the section label, then the tabs', () => {
    render(<AdminSectionHeader section="content" actions={<button type="button">Nuevo</button>} />);

    expect(screen.getByRole('heading', { level: 1, name: 'sections.content' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'tabsLabel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo' })).toBeInTheDocument();
  });
});
