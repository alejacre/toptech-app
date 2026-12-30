import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Crown, Lock } from 'lucide-react';
import { IconCircle } from '@/components/shared/icon-circle';

describe('IconCircle', () => {
  // The glyph is a thin stroke: plain accent reads ~2:1 on the cream card, accent-link clears 3:1.
  it('tints the accent glyph with accent-link, keeping the accent for the fill', () => {
    const { container } = render(<IconCircle icon={Crown} />);
    const circle = container.firstElementChild;
    expect(circle).toHaveClass('bg-accent/10', 'text-accent-link');
    expect(circle).not.toHaveClass('text-accent');
  });

  it('hides the glyph from screen readers: the heading next to it carries the meaning', () => {
    const { container } = render(<IconCircle icon={Lock} tone="neutral" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it.each([
    ['sm', 'size-12', '[&_svg]:size-6'],
    ['md', 'size-14', '[&_svg]:size-6'],
    ['lg', 'size-16', '[&_svg]:size-8'],
  ] as const)('keeps the %s state-card size', (size, box, glyph) => {
    const { container } = render(<IconCircle icon={Lock} size={size} />);
    expect(container.firstElementChild).toHaveClass(box, glyph);
  });
});
