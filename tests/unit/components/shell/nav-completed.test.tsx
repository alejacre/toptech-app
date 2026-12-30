import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NavCompleted } from '@/components/shell/nav-completed';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

describe('NavCompleted', () => {
  it('says "completed" to screen readers next to the check', () => {
    render(<NavCompleted />);
    expect(screen.getByText('completed')).toHaveClass('sr-only');
  });
});
