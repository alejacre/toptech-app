import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The page mounts the static pages' Convex providers; this test is about its content.
vi.mock('@/components/session/client-session-providers', () => ({
  ClientSessionProviders: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

import NotFound from '@/app/[locale]/not-found';

describe('locale 404 page', () => {
  it('says what happened in the heading and offers two ways out', () => {
    render(<NotFound />);

    expect(screen.queryByText('404')).toBeNull();
    // No uppercase label pill above the heading repeating what it says.
    expect(screen.queryByText('badge')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('title');
    expect(screen.getByRole('link', { name: 'backHome' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'analyzeCv' })).toHaveAttribute('href', '/cv-roast');
  });
});
