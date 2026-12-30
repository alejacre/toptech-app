import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithIntl } from '../landing/intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

const posthog = vi.hoisted(() => ({ captureCta: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => posthog }));

import { CareerDiagnostic } from '@/components/career-diagnostic/career-diagnostic';

function answerAll(): void {
  fireEvent.click(screen.getByRole('button', { name: /^«Me llaman, hago la entrevista y luego nada»/ }));
  fireEvent.click(screen.getByRole('button', { name: 'En unos meses (3-6)' }));
  fireEvent.click(screen.getByRole('button', { name: '6-9 años' }));
}

function fillLead(): void {
  fireEvent.change(screen.getByLabelText(/^Nombre/), { target: { value: 'Ana' } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ana@example.com' } });
}

describe('CareerDiagnostic', () => {
  const fetchMock = vi.fn();
  /** Body of the last POST to `url` (the funnel beacons share the mock). */
  const postedTo = (url: string) => {
    const call = fetchMock.mock.calls.filter(([to]) => to === url).at(-1);
    return call?.[1].body;
  };

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/diagnostico?utm_source=linkedin&utm_campaign=oct');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the result and the video right after the last answer, with no email asked first', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    renderWithIntl(<CareerDiagnostic />);

    answerAll();
    expect(posthog.captureEvent).toHaveBeenCalledWith('career_diagnostic_started', { form_version: 'short-v2' });

    expect(screen.getByRole('heading', { level: 1, name: /^Tu perfil interesa, pero no cierras/ })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'Te lo explico en 2 minutos' })).toBeVisible();
    expect(screen.queryByText(/desbloquea/i)).not.toBeInTheDocument();
    const breakPoint = screen.getAllByRole('listitem').find((item) => item.getAttribute('aria-current') === 'step');
    expect(breakPoint).toHaveTextContent('Entrevista');
    expect(posthog.captureEvent).toHaveBeenCalledWith('career_diagnostic_result_viewed', {
      form_version: 'short-v2',
      segment: 'D',
    });
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([to]) => to === '/api/career-diagnostic/funnel')).toHaveLength(2),
    );
    const beacons = fetchMock.mock.calls
      .filter(([to]) => to === '/api/career-diagnostic/funnel')
      .map(([, init]) => JSON.parse(init.body));
    expect(beacons).toEqual([
      { step: 'started', formVersion: 'short-v2', origin: expect.objectContaining({ utm_source: 'linkedin' }) },
      { step: 'completed', formVersion: 'short-v2', origin: expect.objectContaining({ utm_source: 'linkedin' }) },
    ]);
    // Nothing is stored until the visitor asks for the email.
    expect(postedTo('/api/career-diagnostic')).toBeUndefined();
    expect(screen.getByRole('link', { name: 'Quiero TŌPTĒCH Pro' })).toHaveAttribute(
      'href',
      '/pricing?plan=pro&utm_source=linkedin&utm_campaign=oct',
    );
    // Coaching ended: the result sells the Pro tool, never a session with Laura.
    expect(screen.queryByText(/sesión|60 min|llamada/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Empezar gratis con Mock Interview' })).toHaveAttribute(
      'href',
      '/mock-interview',
    );
  });

  it('sends the lead from the optional email card without ticking anything, then confirms', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, segment: 'D' }), { status: 200 }));
    renderWithIntl(<CareerDiagnostic />);

    answerAll();
    expect(screen.getByRole('heading', { level: 2, name: '¿Te lo mando por email?' })).toBeVisible();
    fillLead();
    const submit = screen.getByRole('button', { name: 'Enviar a mi email' });
    expect(screen.getByRole('checkbox', { name: /^Quiero recibir recursos y ofertas/ })).not.toBeChecked();
    expect(screen.getByText(/^Te enviaré tu informe a este email/)).toBeVisible();
    const privacy = screen.getByRole('link', { name: 'Política de privacidad' });
    expect(privacy).toHaveAttribute('href', '/privacy');
    expect(privacy).toHaveAttribute('target', '_blank');

    fireEvent.click(submit);

    const confirmation = await screen.findByRole('status');
    expect(confirmation).toHaveTextContent('Te llega a ana@example.com');
    // The focus moves in an effect, after the render.
    await waitFor(() => expect(confirmation).toHaveFocus());
    const sent = JSON.parse(postedTo('/api/career-diagnostic'));
    expect(sent).toMatchObject({
      name: 'Ana',
      email: 'ana@example.com',
      marketingOptIn: false,
      formVersion: 'short-v2',
      origin: { utm_source: 'linkedin', utm_campaign: 'oct', landingPath: '/diagnostico' },
    });
    expect(sent.answers).toHaveLength(3);
    expect(sent).not.toHaveProperty('consent');
    expect(posthog.captureEvent).toHaveBeenCalledWith('career_diagnostic_submitted', {
      form_version: 'short-v2',
      segment: 'D',
    });
    // The result stays on screen after sending.
    expect(screen.getByRole('heading', { level: 1, name: /^Tu perfil interesa, pero no cierras/ })).toBeVisible();
  });

  it('sends the marketing opt-in only when the optional box is ticked', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, segment: 'D' }), { status: 200 }));
    renderWithIntl(<CareerDiagnostic />);

    answerAll();
    fillLead();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Quiero recibir recursos y ofertas/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enviar a mi email' }));

    await waitFor(() => expect(postedTo('/api/career-diagnostic')).toBeDefined());
    expect(JSON.parse(postedTo('/api/career-diagnostic'))).toMatchObject({ marketingOptIn: true });
  });

  it('points at the field the server rejected', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: false, field: 'linkedinUrl' }), { status: 400 }),
    );
    renderWithIntl(<CareerDiagnostic />);

    answerAll();
    fillLead();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar a mi email' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Pega la URL de tu perfil de linkedin.com'),
    );
  });
});
