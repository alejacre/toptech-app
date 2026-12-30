import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { render, screen } from '@testing-library/react';
import { NumberCounter } from '@/components/shared/number-counter';

const { reduced } = vi.hoisted(() => ({ reduced: { current: false } }));
vi.mock('framer-motion', () => ({ useInView: () => false, useReducedMotion: () => reduced.current }));

describe('NumberCounter', () => {
  it('renders the same first markup with and without reduced motion, so hydration matches', () => {
    reduced.current = false;
    const server = renderToString(<NumberCounter value={58} />);
    reduced.current = true;
    expect(renderToString(<NumberCounter value={58} />)).toBe(server);
  });

  it('shows the value at once with reduced motion, without waiting to be in view', async () => {
    reduced.current = true;
    render(<NumberCounter value={58} />);
    expect(await screen.findByText('58')).toBeInTheDocument();
  });
});
