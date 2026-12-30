import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Spinner } from '@/components/shared/spinner';

describe('Spinner', () => {
  // tailwind-merge drops border-t-transparent when a border colour follows it,
  // which turns the spinner into a solid ring that does not look like it spins.
  it.each(['accent', 'onAccent'] as const)('keeps a transparent top border with the %s tone', (tone) => {
    const { container } = render(<Spinner tone={tone} />);
    expect(container.firstChild).toHaveClass('animate-spin', 'border-t-transparent');
  });
});
