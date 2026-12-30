import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl } from '../landing/intl-harness';

const { mockTimedLicense } = vi.hoisted(() => ({ mockTimedLicense: vi.fn(() => null as unknown) }));
// Real Spanish copy, so the counters read as they ship.
vi.mock('next-intl', async (importOriginal) => importOriginal());

const mocks = vi.hoisted(() => ({ entitlements: undefined as unknown }));
vi.mock('@/hooks/use-timed-license', () => ({ useTimedLicense: () => mockTimedLicense() }));
vi.mock('@/hooks/use-entitlements', () => ({
  useEntitlements: () => mocks.entitlements,
}));

import { NavRemaining, getFeatureUnit } from '@/components/shell/plan-display';
import { SidebarPlanBadge } from '@/components/shell/sidebar-plan-badge';

const freeUser = {
  planCode: 'free',
  status: 'none',
  remainingByFeature: {
    cvRoast: 1,
    salary: 1,
    linkedin: 0,
    mockInterview: 5,
    coverLetter: 0,
    resumeBuilder: 3,
  },
};

describe('getFeatureUnit', () => {
  it('meters the interview in minutes and every other tool in uses', () => {
    expect(getFeatureUnit('interview')).toBe('minutes');
    expect(getFeatureUnit('cv')).toBe('uses');
    expect(getFeatureUnit('jobTracker')).toBe('uses');
  });
});

describe('NavRemaining', () => {
  it('shows interview minutes as "N min" with a spoken label', () => {
    renderWithIntl(<NavRemaining remaining={60} unit="minutes" />);

    const counter = screen.getByTestId('nav-remaining');
    expect(counter).toHaveTextContent('60 min');
    expect(screen.getByText('60 minutos restantes')).toHaveClass('sr-only');
  });

  it('keeps plain counts for tools metered in uses', () => {
    renderWithIntl(<NavRemaining remaining={3} />);

    expect(screen.getByText('3')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('3 usos restantes')).toHaveClass('sr-only');
  });

  it('locks the interview once the minutes run out', () => {
    renderWithIntl(<NavRemaining remaining={0} unit="minutes" />);

    expect(screen.getByTestId('nav-remaining-lock')).toBeInTheDocument();
    expect(screen.getByText('Sin minutos disponibles')).toHaveClass('sr-only');
  });

  it('shows the infinity marker when the interview is uncapped', () => {
    renderWithIntl(<NavRemaining remaining={null} unit="minutes" />);

    expect(screen.getByTestId('nav-remaining-unlimited')).toHaveTextContent('∞');
  });
});

describe('SidebarPlanBadge', () => {
  // UX-03: each tool has its own pool, so the badge never sums them up.
  it('names the plan without a total of uses', () => {
    mocks.entitlements = freeUser;
    renderWithIntl(<SidebarPlanBadge />);

    expect(screen.getByText('Plan Gratuito')).toBeInTheDocument();
    expect(screen.queryByText(/\d/)).not.toBeInTheDocument();
  });
});

describe('NavRemaining tooltip', () => {
  it('explains the bare number on hover', () => {
    renderWithIntl(<NavRemaining remaining={3} />);
    // On the hidden visible number, so screen readers only hear the sr-only copy once.
    expect(screen.getByText('3')).toHaveAttribute('title', '3 usos restantes');
  });
});

describe('SidebarPlanBadge with a timed licence', () => {
  const END = Date.UTC(2027, 0, 20, 23, 30); // 00:30 Madrid

  it('shows the talk pass and its end time while the licence runs, still offering Upgrade', () => {
    mocks.entitlements = freeUser;
    mockTimedLicense.mockReturnValue({ name: 'Charla', startsAt: END - 7_200_000, endsAt: END, phase: 'active' });
    renderWithIntl(<SidebarPlanBadge />);
    expect(screen.getByText('Acceso de charla')).toBeInTheDocument();
    expect(screen.getByTestId('plan-live-pass')).toHaveTextContent('Hasta las 00:30');
    expect(screen.getByRole('link', { name: /Mejorar plan/i })).toBeInTheDocument();
    mockTimedLicense.mockReturnValue(null);
  });

  it('keeps the plan of a paid account that redeemed a licence', () => {
    mocks.entitlements = { ...freeUser, planCode: 'elite_3m_500', status: 'active' };
    mockTimedLicense.mockReturnValue({ name: 'Charla', startsAt: END - 7_200_000, endsAt: END, phase: 'active' });
    renderWithIntl(<SidebarPlanBadge />);
    expect(screen.getByText('Plan Elite')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-live-pass')).not.toBeInTheDocument();
    mockTimedLicense.mockReturnValue(null);
  });

  it('announces an upcoming licence and keeps the free plan', () => {
    mocks.entitlements = freeUser;
    mockTimedLicense.mockReturnValue({ name: 'Charla', startsAt: END - 7_200_000, endsAt: END, phase: 'upcoming' });
    renderWithIntl(<SidebarPlanBadge />);
    expect(screen.getByText('Plan Gratuito')).toBeInTheDocument();
    expect(screen.getByTestId('plan-live-pass')).toHaveTextContent('empieza el 20 de enero a las 22:30');
    mockTimedLicense.mockReturnValue(null);
  });
});
