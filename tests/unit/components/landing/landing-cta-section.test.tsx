import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithIntl } from './intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());
const analytics = vi.hoisted(() => ({ captureCta: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => analytics,
}));

import LandingCtaSection from '@/components/landing/cta/landing-cta-section';

describe('LandingCtaSection', () => {
  it('links the career diagnostic only when it is enabled', () => {
    const { unmount } = renderWithIntl(<LandingCtaSection />);
    expect(screen.queryByRole('link', { name: /diagnóstico/ })).not.toBeInTheDocument();
    unmount();

    renderWithIntl(<LandingCtaSection showDiagnosticLink />);
    const link = screen.getByRole('link', {
      name: '¿No sabes por qué no te contratan? Haz el diagnóstico en 1 minuto',
    });
    expect(link).toHaveAttribute('href', '/diagnostico');
    fireEvent.click(link);
    expect(analytics.captureCta).toHaveBeenCalledWith('cta_section_diagnostic', { landing_version: 'v3' });
  });
});
