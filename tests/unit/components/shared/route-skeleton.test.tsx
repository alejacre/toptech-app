import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RouteSkeleton, type RouteSkeletonVariant } from '@/components/shared/route-skeleton';
import { FEATURE_COLORS } from '@/lib/constants/design-tokens';

const VARIANTS: RouteSkeletonVariant[] = ['feature', 'dashboard', 'profile', 'wizard'];

describe('RouteSkeleton', () => {
  it.each(VARIANTS)('%s variant announces loading once for assistive tech, without a spinner', (variant) => {
    const { container } = render(<RouteSkeleton variant={variant} />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveAttribute('aria-busy', 'true');
    // Screen readers read the text; sighted users only see the layout blocks.
    expect(screen.getByText('default')).toHaveClass('sr-only');
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it.each(VARIANTS)('%s variant uses pulsing muted blocks that respect reduced motion', (variant) => {
    const { container } = render(<RouteSkeleton variant={variant} />);

    const blocks = container.querySelectorAll('[aria-hidden="true"].animate-pulse');
    expect(blocks.length).toBeGreaterThan(3);
    blocks.forEach((block) => {
      expect(block).toHaveClass('motion-reduce:animate-none');
      // Pills and avatars round to full; everything else keeps the card radius.
      expect(block.className).toMatch(/\brounded-(lg|full)\b/);
    });
  });

  it('feature variant mirrors the tool header without an eyebrow pill', () => {
    const { container } = render(<RouteSkeleton variant="feature" feature="cv" />);

    // FeaturePageShell shows only the title and subtitle above the form card.
    expect(container.querySelector('[data-accent]')).toBeNull();
    expect(container.querySelector('.rounded-full')).toBeNull();
    expect(container.innerHTML).not.toContain(FEATURE_COLORS.cv.bgSubtle);
    expect(screen.getByRole('status')).toHaveAttribute('data-feature', 'cv');
  });

  it('tints the profile accent block with the profile colour', () => {
    const { container } = render(<RouteSkeleton variant="profile" />);

    expect(container.querySelector('[data-accent]')).toHaveClass(FEATURE_COLORS.profile.bgSubtle);
  });
});
