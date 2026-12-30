import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl } from '../landing/intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

import Footer from '@/components/general/footer';

describe('Footer newsletter form', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    { closed: 'true', forms: 0 },
    { closed: 'false', forms: 1 },
  ])('shows $forms form with the closed switch on $closed', ({ closed, forms }) => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', closed);
    renderWithIntl(<Footer hideNewsletter={false} />);
    expect(screen.queryAllByPlaceholderText(/@/)).toHaveLength(forms);
  });
});
