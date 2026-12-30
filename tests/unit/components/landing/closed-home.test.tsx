import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl } from './intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

import { ClosedHome } from '@/components/landing/closed/closed-home';

vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

describe('ClosedHome', () => {
  it('leads to the public code and to the account data', () => {
    renderWithIntl(<ClosedHome />);
    expect(screen.getByRole('link', { name: 'Ver el código en GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/alejacre/toptech-app',
    );
    expect(screen.getByRole('link', { name: 'Entrar a mis datos' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Fprofile%2Faccount',
    );
  });
});
