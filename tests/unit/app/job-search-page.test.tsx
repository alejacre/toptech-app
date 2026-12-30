import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../mocks/convex';

const mocks = vi.hoisted(() => ({ push: vi.fn(), redirect: vi.fn() }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mocks.push }), redirect: mocks.redirect }));
vi.mock('@/components/auth/auth-gate', () => ({
  AuthGate: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/job-search/job-search-home', () => ({
  JobSearchHome: () => <main aria-label="home" />,
  JobSearchHomeSkeleton: () => null,
}));
vi.mock('@/components/shell/tour/guided-tour', () => ({ AutomaticTour: () => null }));

import JobSearchPage from '@/app/[locale]/(app)/job-search/page';
import RoadmapRedirect from '@/app/[locale]/(app)/roadmap/page';
import DashboardRedirect from '@/app/[locale]/(app)/dashboard/page';

describe('Tu búsqueda page', () => {
  it('sends a user without a profile to onboarding before showing the home', () => {
    mockUseQuery.mockReturnValue({ hasProfile: false, skippedOnboarding: false });
    render(<JobSearchPage />);
    expect(mocks.push).toHaveBeenCalledWith('/onboarding');
    expect(screen.queryByRole('main', { name: 'home' })).not.toBeInTheDocument();
  });

  it('shows the home once onboarding is done or skipped', () => {
    mockUseQuery.mockReturnValue({ hasProfile: false, skippedOnboarding: true });
    render(<JobSearchPage />);
    expect(screen.getByRole('main', { name: 'home' })).toBeInTheDocument();
  });

  it('keeps the old /roadmap URL working by redirecting to /job-search', async () => {
    await RoadmapRedirect({ params: Promise.resolve({ locale: 'fr' }) });
    expect(mocks.redirect).toHaveBeenCalledWith({ href: '/job-search', locale: 'fr' });
  });

  it('sends the old /dashboard URL to the localized /job-search', async () => {
    await DashboardRedirect({ params: Promise.resolve({ locale: 'en' }) });
    expect(mocks.redirect).toHaveBeenCalledWith({ href: '/job-search', locale: 'en' });
  });
});
