import React from 'react';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { B2BAccessBoundary, B2BRouteError } from '@/components/b2b/b2b-states';

const mockPathname = vi.fn(() => '/');

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => mockPathname(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
}));

describe('B2BAccessBoundary', () => {
  it('requires authentication for the organization routes', () => {
    render(
      <B2BAccessBoundary isAuthenticated={false} hasAccess={false}>
        <div>workspace</div>
      </B2BAccessBoundary>,
    );

    expect(screen.getByRole('heading', { name: 'loginTitle' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'login' })).toHaveAttribute('href', '/auth/login');
  });

  it('sends the organization route along so login returns the user there', () => {
    mockPathname.mockReturnValueOnce('/organizations/org-1');
    render(
      <B2BAccessBoundary isAuthenticated={false} hasAccess={false}>
        <div>workspace</div>
      </B2BAccessBoundary>,
    );

    expect(screen.getByRole('link', { name: 'login' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Forganizations%2Forg-1',
    );
  });

  it('blocks authenticated users without an operator role or invitation', () => {
    render(
      <B2BAccessBoundary isAuthenticated hasAccess={false}>
        <div>workspace</div>
      </B2BAccessBoundary>,
    );

    expect(screen.getByRole('heading', { name: 'noAccessTitle' })).toBeInTheDocument();
    expect(screen.queryByText('workspace')).not.toBeInTheDocument();
  });

  it('renders the workspace for an active role or pending operator invitation', () => {
    render(
      <B2BAccessBoundary isAuthenticated hasAccess>
        <div>workspace</div>
      </B2BAccessBoundary>,
    );

    expect(screen.getByText('workspace')).toBeInTheDocument();
  });

  it('offers retry and a safe exit when a B2B route fails', () => {
    const retry = vi.fn();
    render(<B2BRouteError onRetry={retry} />);

    screen.getByRole('button', { name: 'retry' }).click();
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'backToOrganizations' })).toHaveAttribute('href', '/organizations');
  });
});
