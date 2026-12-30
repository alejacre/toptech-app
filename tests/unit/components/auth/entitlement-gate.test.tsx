import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockUseFeatureRemaining = vi.fn();
const mockTrack = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mockTrack }));

vi.mock('@/hooks/use-entitlements', () => ({
  useFeatureRemaining: () => mockUseFeatureRemaining(),
}));

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => <div {...props}>{children}</div>,
  },
}));

vi.mock('@/lib/constants/design-tokens', () => ({
  ANIMATION: {
    entrance: { y: 20, stagger: 0.1 },
    duration: { fast: 0.2, normal: 0.3, slow: 0.5 },
    reveal: { duration: 0.5, offset: 40 },
    ease: { default: [0.25, 0.4, 0.25, 1], smooth: [0.4, 0, 0.2, 1], hero: [0.16, 1, 0.3, 1] },
  },
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));

import { EntitlementGate } from '@/components/auth/entitlement-gate';

describe('EntitlementGate', () => {
  it('should show loading spinner when remaining is undefined', () => {
    mockUseFeatureRemaining.mockReturnValue(undefined);
    const { container } = render(
      <EntitlementGate featureKey="cv">
        <div>Content</div>
      </EntitlementGate>,
    );
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
    expect(screen.queryByText('Content')).not.toBeInTheDocument();
  });

  it('should show upsell card when remaining is 0', () => {
    mockUseFeatureRemaining.mockReturnValue(0);
    render(
      <EntitlementGate featureKey="cv">
        <div>Content</div>
      </EntitlementGate>,
    );
    expect(screen.getByText('title')).toBeInTheDocument();
    expect(screen.getByText('cta')).toBeInTheDocument();
    expect(screen.queryByText('Content')).not.toBeInTheDocument();
    expect(mockTrack).toHaveBeenCalledWith('paywall_viewed', { surface: 'tool', feature: 'cv' });
  });

  it('should render children when remaining > 0', () => {
    mockUseFeatureRemaining.mockReturnValue(5);
    render(
      <EntitlementGate featureKey="salary">
        <div>Feature Content</div>
      </EntitlementGate>,
    );
    expect(screen.getByText('Feature Content')).toBeInTheDocument();
  });

  it('states the real Pro allowance for the tool instead of unlimited access, never Elite', () => {
    mockUseFeatureRemaining.mockReturnValue(0);
    render(
      <EntitlementGate featureKey="cv">
        <div>Content</div>
      </EntitlementGate>,
    );
    expect(screen.getByText('subtitleWithCounts {"pro":24}')).toBeInTheDocument();
  });

  it('should link to pricing page in upsell', () => {
    mockUseFeatureRemaining.mockReturnValue(0);
    render(
      <EntitlementGate featureKey="linkedin">
        <div>Content</div>
      </EntitlementGate>,
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/pricing');
  });

  // The crown in the circle already says "Pro"; the button says what it does.
  it('shows the crown once, above the heading, not again inside the button', () => {
    mockUseFeatureRemaining.mockReturnValue(0);
    const { container } = render(
      <EntitlementGate featureKey="cv">
        <div>Content</div>
      </EntitlementGate>,
    );
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(screen.getByRole('link').querySelector('svg')).toBeNull();
  });
});
