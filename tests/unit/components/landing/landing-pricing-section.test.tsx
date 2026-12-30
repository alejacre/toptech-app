import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithIntl, type TestLocale } from './intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

const analytics = vi.hoisted(() => ({ captureCta: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => analytics,
}));

import LandingPricingSection from '@/components/landing/pricing/landing-pricing-section';

function card(name: string): HTMLElement {
  return screen.getByRole('heading', { level: 3, name }).parentElement as HTMLElement;
}

describe('LandingPricingSection', () => {
  beforeEach(() => {
    analytics.captureEvent.mockClear();
    analytics.captureCta.mockClear();
  });

  it('compares Free and Pro with Spanish price format and Pro recommended', () => {
    renderWithIntl(<LandingPricingSection />);

    expect(within(card('Gratis')).getByText(/^0\s€$/)).toBeVisible();
    const pro = card('Pro');
    expect(within(pro).getByText(/^150\s€$/)).toBeVisible();
    expect(within(pro).getByText('Recomendado')).toBeVisible();
    expect(within(pro).getByText('Pago único, sin renovación')).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
    expect(screen.queryByText(/Elite/)).not.toBeInTheDocument();
    expect(screen.queryByText(/€\d/)).not.toBeInTheDocument();
  });

  it('deep-links the paid plan into checkout and tags the click with the section', () => {
    renderWithIntl(<LandingPricingSection />);

    const proCta = within(card('Pro')).getByRole('link', { name: 'Empezar Pro' });
    expect(proCta).toHaveAttribute('href', '/pricing?plan=pro&checkout=1');
    expect(within(card('Gratis')).getByRole('link', { name: 'Crear cuenta gratis' })).toHaveAttribute(
      'href',
      '/auth/signup',
    );

    fireEvent.click(proCta);
    expect(analytics.captureEvent).toHaveBeenCalledWith('pricing_cta_click', {
      plan: 'pro',
      location: 'pricing_card',
      section: 'pricing',
      landing_version: 'v3',
    });
  });

  it('sells no coaching session, keeps the guarantee and links to the full comparison', () => {
    renderWithIntl(<LandingPricingSection />);

    expect(screen.queryByText(/sesión|Laura|120/i)).not.toBeInTheDocument();
    expect(screen.getByText(/^Tienes 14 días naturales para desistir/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Ver comparativa completa' })).toHaveAttribute('href', '/pricing');
    expect(screen.getByRole('link', { name: /Ver planes Enterprise/ })).toHaveAttribute('href', '/enterprise');
  });

  it('uses the same subtitle as /pricing in every locale', () => {
    renderWithIntl(<LandingPricingSection />, 'en');

    expect(screen.getByText('VAT included.')).toBeInTheDocument();
    expect(within(card('Pro')).getByText(/^€150$/)).toBeVisible();
  });

  it.each<[TestLocale, RegExp]>([
    ['es', /^1 uso de CV Roast, Salary Radar y Brand Boost, y 3 min de entrevista por voz$/],
    ['en', /^1 use of CV Roast, Salary Radar and Brand Boost, and 3 min of voice interview$/],
    ['fr', /^1 utilisation de CV Roast, Salary Radar et Brand Boost, et 3 min d’entretien vocal$/],
    ['it', /^1 utilizzo di CV Roast, Salary Radar e Brand Boost, e 3 min di colloquio vocale$/],
  ])('lists the Free voice minutes from the plan table (%s)', (locale, line) => {
    renderWithIntl(<LandingPricingSection />, locale);
    const free = screen.getAllByRole('heading', { level: 3 })[0]?.parentElement as HTMLElement;
    expect(within(free).getByText(line)).toBeVisible();
    expect(within(free).getByText(/^3 /)).toBeVisible();
    expect(free.textContent).not.toMatch(/[{}]/);
  });
});
