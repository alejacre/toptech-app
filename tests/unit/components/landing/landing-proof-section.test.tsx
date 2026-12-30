import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl } from './intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());
vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => ({ captureCta: vi.fn(), captureEvent: vi.fn() }),
}));

import LandingProofSection from '@/components/landing/proof/landing-proof-section';

describe('LandingProofSection', () => {
  it('introduces Laura and quotes three recommendations with name and role', () => {
    renderWithIntl(<LandingProofSection />);

    expect(screen.getByRole('heading', { level: 2, name: 'Quién te acompaña' })).toBeInTheDocument();
    expect(screen.getByText('Laura Pérez')).toBeVisible();
    expect(screen.getByText('Exreclutadora de Amazon')).toBeVisible();

    const quotes = screen.getAllByRole('blockquote');
    expect(quotes).toHaveLength(3);
    for (const quote of quotes) expect(quote.textContent).not.toMatch(/…/);

    expect(screen.getByText('Example Person 5')).toBeVisible();
    // Company on its own line when the role does not already name it…
    expect(screen.getAllByText('Puesto de ejemplo')[0]).toBeVisible();
    expect(screen.getByText('Fabrikam')).toBeVisible();
    // …and not repeated when it does.
    expect(screen.getByText('Ex PM en Contoso')).toBeVisible();
  });

  it('is the target of the footer "About" link', () => {
    renderWithIntl(<LandingProofSection />);
    expect(document.getElementById('proof')).not.toBeNull();
  });
});
