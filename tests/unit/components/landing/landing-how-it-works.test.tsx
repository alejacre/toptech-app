import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithIntl } from './intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());
const analytics = vi.hoisted(() => ({ captureCta: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => analytics,
}));

import LandingHowItWorks, { STEP_TOOLS } from '@/components/landing/how-it-works/landing-how-it-works';
import { VSL_POSTER } from '@/components/landing/vsl/vsl-player';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';
import { getTool } from '@/lib/tool-catalogue';

describe('LandingHowItWorks', () => {
  it('maps every plan tool to exactly one step', () => {
    const planTools = Object.keys(PLAN_LIMITS_DISPLAY.pro).sort();
    expect(
      STEP_TOOLS.flat()
        .map((id) => getTool(id).billingKey)
        .sort(),
    ).toEqual(planTools);
  });

  it('renders three ordered steps, each listing its tools as links', () => {
    renderWithIntl(<LandingHowItWorks />);

    expect(screen.getByRole('heading', { level: 2, name: 'De CV a oferta en 3 pasos' })).toBeInTheDocument();
    const steps = within(screen.getAllByRole('list')[0]).getAllByRole('heading', { level: 3 });
    expect(steps.map((step) => step.textContent)).toEqual([
      '1. Descubre qué falla',
      '2. Arregla tu CV y tu LinkedIn',
      '3. Entrevista y negocia',
    ]);
    expect(screen.getByRole('link', { name: 'CV Roast' })).toHaveAttribute('href', '/cv-roast');
    expect(screen.getByRole('link', { name: 'Mi CV' })).toHaveAttribute('href', '/resume-builder');
    expect(screen.queryByText('Recursos')).not.toBeInTheDocument();
  });

  it("hosts Laura's video as a facade: local poster first, YouTube only after a click", () => {
    renderWithIntl(<LandingHowItWorks />, 'en');

    const video = document.getElementById('video') as HTMLElement;
    expect(video.querySelector('iframe')).toBeNull();
    const poster = video.querySelector('img') as HTMLImageElement;
    expect(decodeURIComponent(poster.getAttribute('src') ?? '')).toContain(VSL_POSTER);
    expect(within(video).getByText('5 min, in Spanish')).toBeVisible();

    fireEvent.click(
      within(video).getByRole('button', {
        name: /^Play video: The 3 mistakes that keep your CV from ever landing an interview/,
      }),
    );

    expect((video.querySelector('iframe') as HTMLIFrameElement).src).toMatch(
      /^https:\/\/www\.youtube-nocookie\.com\/embed\//,
    );
    expect(analytics.captureEvent).toHaveBeenCalledWith(
      'vsl_play',
      expect.objectContaining({ section: 'how_it_works', landing_version: 'v3' }),
    );
  });

  it('ends with the same signup CTA as the hero', () => {
    renderWithIntl(<LandingHowItWorks />, 'fr');

    expect(screen.getByRole('link', { name: 'Analyser mon CV gratuitement' })).toHaveAttribute('href', '/auth/signup');
  });
});
