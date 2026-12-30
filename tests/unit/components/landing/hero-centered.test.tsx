import { renderToString } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import es from '../../../../messages/es.json';
import { CvRoastExampleCard } from '@/components/landing/hero/cv-roast-example-card';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithIntl } from './intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

const analytics = vi.hoisted(() => ({ captureCta: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => analytics,
}));

import HeroCentered from '@/components/landing/hero/hero-centered';

function hero(): HTMLElement {
  return document.getElementById('hero') as HTMLElement;
}

describe('HeroCentered', () => {
  beforeEach(() => {
    analytics.captureCta.mockClear();
    analytics.captureEvent.mockClear();
  });

  it('says what the product is: AI tools by an ex-Amazon recruiter, in one sentence', () => {
    renderWithIntl(<HeroCentered />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Mejora tu CV y prepara tus entrevistas tech.' }),
    ).toBeVisible();
    expect(
      within(hero()).getByText(/^Las 6 herramientas con IA de Laura Pérez, ex-Amazon, leen tu CV como un reclutador/),
    ).toBeVisible();
  });

  it('keeps a single signup CTA with the free and privacy reassurance', () => {
    renderWithIntl(<HeroCentered />);

    const cta = within(hero()).getByRole('link', { name: 'Analizar mi CV gratis' });
    expect(cta).toHaveAttribute('href', '/auth/signup');
    expect(within(hero()).getByText('Gratis, sin tarjeta. No entrenamos modelos con tu CV.')).toBeVisible();

    fireEvent.click(cta);
    expect(analytics.captureCta).toHaveBeenCalledWith('hero', {
      cta_text: 'Analizar mi CV gratis',
      landing_version: 'v3',
    });
  });

  it('anchors the price on the Pro plan, with no session, and links to the plans', () => {
    renderWithIntl(<HeroCentered />);

    const anchor = within(hero()).getByRole('link', {
      name: /^Pro: 150\s€ \/ 3 meses, pago único$/,
    });
    expect(anchor).toHaveAttribute('href', '#pricing');
    expect(within(hero()).queryByText(/Elite|500|sesión/)).not.toBeInTheDocument();
    expect(within(hero()).queryByRole('link', { name: /diagnóstico/ })).not.toBeInTheDocument();
  });

  it('shows the product itself: the labelled CV Roast example result', () => {
    renderWithIntl(<HeroCentered />);

    const card = within(hero()).getByRole('figure', { name: 'Resultado de CV Roast, Ejemplo' });
    expect(within(card).getByText('Ejemplo')).toBeVisible();
  });

  it('puts the real example score in the server HTML, so hydration matches with reduced motion', () => {
    const html = renderToString(
      <NextIntlClientProvider locale="es" messages={es} timeZone="Europe/Madrid">
        <CvRoastExampleCard />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('>58<');
  });

  it("links to Laura's video lower on the page instead of loading it in the hero", () => {
    renderWithIntl(<HeroCentered />);

    expect(hero().querySelector('iframe')).toBeNull();
    const link = within(hero()).getByRole('link', { name: 'Laura te explica los 3 errores del CV' });
    expect(link).toHaveAttribute('href', '#video');
    fireEvent.click(link);
    expect(analytics.captureCta).toHaveBeenCalledWith('hero_video', { landing_version: 'v3' });
  });

  it('shows the trust line with one avatar per named company', () => {
    renderWithIntl(<HeroCentered />);

    const trust = screen.getByText('Ejemplos ficticios de Contoso, Northwind y Fabrikam');
    const avatars = (trust.parentElement as HTMLElement).querySelectorAll('img');
    expect(avatars).toHaveLength(3);
  });
});
