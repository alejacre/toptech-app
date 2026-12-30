import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string) => key, { raw: () => ['insight'] }),
}));
vi.mock('@/components/auth/use-current-location-redirect', () => ({ useCurrentLocationRedirect: () => '/cv-roast' }));

import { GuestPreview } from '@/components/auth/guest-preview';
import { CvRoastSample } from '@/components/auth/guest-preview-samples';

describe('GuestPreview', () => {
  it('keeps the heading outline one level under the page h1', () => {
    render(
      <>
        <h1>Tool</h1>
        <GuestPreview variant="paid">
          <CvRoastSample />
        </GuestPreview>
      </>,
    );

    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toContain('title');
  });

  // The circle above already shows the glyph; repeating it inside the buttons adds no meaning.
  it.each(['free', 'paid'] as const)('keeps the %s call-to-action buttons text-only', (variant) => {
    render(
      <GuestPreview variant={variant}>
        <p>sample</p>
      </GuestPreview>,
    );
    const cta = screen.getByTestId('guest-preview-cta');
    expect(cta.querySelectorAll('svg')).toHaveLength(1);
    for (const name of ['signup', 'login'])
      expect(screen.getByRole('button', { name }).querySelector('svg')).toBeNull();
  });
});
