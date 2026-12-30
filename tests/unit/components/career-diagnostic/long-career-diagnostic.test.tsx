import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithIntl } from '../landing/intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

const posthog = vi.hoisted(() => ({ captureCta: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => posthog }));

import { LongCareerDiagnostic } from '@/components/career-diagnostic/long-career-diagnostic';

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const heading = () => screen.getByRole('heading', { level: 1 });

/** Intro to P3: data, 6-9 years, two motivations (a third is blocked). */
function answerBlockOne(): void {
  click('Empezar');
  fireEvent.change(screen.getByLabelText('Área'), { target: { value: 'data' } });
  expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  click('6-9');
  click('Continuar');
  click('«Cobro lo mismo que hace 3 años y la compra me cuesta un 20% más»');
  click('«Quiero trabajar desde casa o con horario flexible»');
  expect(screen.getByRole('button', { name: '«Mi sector se me ha quedado pequeño»' })).toBeDisabled();
  click('Continuar');
}

function answerToResult(budget: string, salary?: { current: string; target: string }): void {
  click('Cuando salga algo que merezca la pena');
  click('«Apenas me afecta»');
  if (salary) {
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Cobro ahora' })).getByRole('button', { name: salary.current }),
    );
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Debería cobrar' })).getByRole('button', { name: salary.target }),
    );
    click('Continuar');
  } else click('Prefiero no decirlo');
  click(budget);
  fireEvent.change(screen.getByLabelText(/Tu respuesta/), { target: { value: '  Me da miedo equivocarme  ' } });
  click('Continuar');
}

/** The optional email card under the result. */
function sendByEmail(): void {
  fireEvent.change(screen.getByLabelText(/^Nombre/), { target: { value: 'Ana' } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ana@example.com' } });
  // Only the optional marketing box is a checkbox, and it starts unticked.
  expect(screen.getByRole('checkbox', { name: /^Quiero recibir recursos y ofertas/ })).not.toBeChecked();
  click('Enviar a mi email');
}

/** Calls no test mocked: the form swallows fetch errors, so they are checked after each test. */
const unmocked: string[] = [];

/** The lead POST answers with `payload` (a fresh response per call); the funnel beacons keep the default. */
function respond(payload: Record<string, unknown>): void {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/career-diagnostic/funnel') return new Response(null, { status: 204 });
    if (url === '/api/career-diagnostic') {
      return new Response(JSON.stringify({ success: true, ...payload }), { status: 200 });
    }
    unmocked.push(url);
    throw new Error(`Unmocked fetch: ${url}`);
  });
}

const fetchMock = vi.fn();
/** Body of the last POST to `url` (the funnel beacons share the mock). */
const postedTo = (url: string) => fetchMock.mock.calls.filter(([to]) => to === url).at(-1)?.[1].body;

describe('LongCareerDiagnostic', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    // Only the funnel beacons answer by default; any other call must be mocked by the test.
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/career-diagnostic/funnel') return new Response(null, { status: 204 });
      unmocked.push(url);
      throw new Error(`Unmocked fetch: ${url}`);
    });
    posthog.captureEvent.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/diagnostico/completo?utm_source=newsletter&utm_campaign=oct');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    const missed = unmocked.splice(0);
    if (missed.length) throw new Error(`Unmocked fetch calls: ${missed.join(', ')}`);
  });

  it("opens on the pitch without Laura's photo, keeping her credential as text", () => {
    renderWithIntl(<LongCareerDiagnostic />);

    expect(screen.getByRole('heading', { level: 1, name: 'Tu diagnóstico de carrera completo' })).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Laura Pérez, exreclutadora de Amazon')).toBeVisible();
  });

  it('counts the picks of a multi-select question against its cap', () => {
    renderWithIntl(<LongCareerDiagnostic />);
    click('Empezar');
    fireEvent.change(screen.getByLabelText('Área'), { target: { value: 'data' } });
    click('6-9');
    click('Continuar');

    expect(screen.getByText('Elige hasta 2')).toBeVisible();
    expect(screen.getByText('0 de 2')).toBeVisible();
    click('«Quiero trabajar desde casa o con horario flexible»');
    expect(screen.getByText('1 de 2')).toBeVisible();
    click('«Mi sector se me ha quedado pequeño»');
    expect(screen.getByText('2 de 2')).toBeVisible();
    expect(screen.getByText('Ya tienes 2')).toBeVisible();
    click('«Mi sector se me ha quedado pequeño»');
    expect(screen.getByText('Elige hasta 2')).toBeVisible();
  });

  it('shows the real result right after the last screen, before any email', () => {
    renderWithIntl(<LongCareerDiagnostic />);
    answerBlockOne();
    click('«Lo pienso cada lunes, pero todavía no he movido ficha»');
    click('«Nada: quiero cambiar ya»');
    // «Nada» stands alone: no count towards the cap.
    expect(screen.getByText('Elige hasta 2')).toBeVisible();
    expect(screen.queryByText(/^\d de 2$/)).toBeNull();
    click('Continuar');
    click('Cuando salga algo que merezca la pena');
    click('«Apenas me afecta»');
    click('Prefiero no decirlo');
    click('Menos de 200 €');
    click('Continuar');

    expect(heading()).toHaveTextContent(/^Tu problema no es el CV/);
    expect(screen.queryByText(/desbloquea/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '¿Te lo mando por email?' })).toBeVisible();
    expect(posthog.captureEvent).toHaveBeenCalledWith('career_diagnostic_result_viewed', {
      form_version: 'long-v2',
      segment: 'E',
    });
    expect(fetchMock.mock.calls.some(([to]) => to === '/api/career-diagnostic')).toBe(false);
  });

  it('skips the search block for people not searching yet and shows the E result with their words', async () => {
    respond({ segment: 'E' });
    renderWithIntl(<LongCareerDiagnostic />);

    answerBlockOne();
    expect(heading()).toHaveTextContent('¿En qué punto estás?');
    expect(screen.getByText('Pregunta 3 de 12')).toBeVisible();
    click('«Lo pienso cada lunes, pero todavía no he movido ficha»');

    expect(heading()).toHaveTextContent('¿Qué te frena para cambiar ya?');
    expect(screen.getByText('Pregunta 4 de 9')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Más información' })).toHaveAccessibleDescription(/^A veces el bloqueo/);
    click('«Con la que está cayendo, mejor no moverme»');
    click('«Nada: quiero cambiar ya»');
    expect(screen.getByRole('button', { name: '«Con la que está cayendo, mejor no moverme»' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    click('«Con la que está cayendo, mejor no moverme»');
    expect(screen.getByRole('button', { name: '«Nada: quiero cambiar ya»' })).toHaveAttribute('aria-pressed', 'false');
    click('Continuar');
    answerToResult('«Por ahora, prefiero recursos gratis»');

    expect(
      await screen.findByRole('heading', { level: 1, name: /^Tu problema no es el CV; es que cambiar/ }),
    ).toBeVisible();
    expect(screen.getByText(/^Quieres cambiar, pero con la que está cayendo, prefieres no moverte\./)).toBeVisible();
    expect(
      screen.getByText('Me dijiste: «Me da miedo equivocarme». Esto es lo que yo haría en tu lugar.'),
    ).toBeVisible();
    const breakPoint = screen.getAllByRole('listitem').find((item) => item.getAttribute('aria-current') === 'step');
    expect(breakPoint).toHaveTextContent('Decisión');
    expect(screen.getByRole('link', { name: /^Empieza gratis con Salary Radar/ })).toHaveAttribute(
      'href',
      '/salary?utm_source=newsletter&utm_campaign=oct',
    );
    expect(screen.getByRole('link', { name: 'Quiero TŌPTĒCH Pro' })).toHaveAttribute(
      'href',
      '/pricing?plan=pro&utm_source=newsletter&utm_campaign=oct',
    );

    sendByEmail();
    expect(await screen.findByRole('status')).toHaveTextContent('Te llega a ana@example.com');
    const sent = JSON.parse(postedTo('/api/career-diagnostic'));
    expect(sent).toMatchObject({
      formVersion: 'long-v2',
      freeText: 'Me da miedo equivocarme',
      marketingOptIn: false,
    });
    expect(sent.answers.map((a: { questionId: string }) => a.questionId)).toEqual([
      'area',
      'experience',
      'motivation',
      'motivation',
      'stage',
      'brakes',
      'timeline',
      'ai',
      'budget',
    ]);
    expect(JSON.stringify(posthog.captureEvent.mock.calls)).not.toContain('equivocarme');
  });

  it('drops stale search answers when the visitor goes back and changes the stage', async () => {
    respond({ segment: 'E' });
    renderWithIntl(<LongCareerDiagnostic />);

    answerBlockOne();
    click('«Busco en serio: aplico cada semana»');
    expect(screen.getByText('Pregunta 4 de 12')).toBeVisible();
    fireEvent.click(within(screen.getByRole('group', { name: 'Candidaturas' })).getByRole('button', { name: '11-30' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Entrevistas' })).getByRole('button', { name: '0' }));
    click('Continuar');
    click('«Le doy a Easy Apply o me apunto en portales»');
    expect(heading()).toHaveTextContent('¿Qué frase describe mejor tu búsqueda?');

    click('Atrás');
    click('Atrás');
    click('Atrás');
    click('«Lo pienso cada lunes, pero todavía no he movido ficha»');
    click('«Nada: quiero cambiar ya»');
    click('Continuar');
    answerToResult('Menos de 200 €');

    await screen.findByRole('heading', { level: 1, name: /^Tu problema no es el CV/ });
    sendByEmail();
    await screen.findByRole('status');
    const sent = JSON.parse(postedTo('/api/career-diagnostic'));
    const searchQuestions = ['applications', 'interviews', 'channel', 'breakpoint'];
    expect(sent.answers.filter((a: { questionId: string }) => searchQuestions.includes(a.questionId))).toEqual([]);
  });

  it('offers hot leads the Pro plan first and the free tool second, plus the second brake', async () => {
    renderWithIntl(<LongCareerDiagnostic />);

    answerBlockOne();
    click('«Estoy sin trabajo y buscar es ahora mi trabajo»');
    fireEvent.click(within(screen.getByRole('group', { name: 'Candidaturas' })).getByRole('button', { name: '11-30' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Entrevistas' })).getByRole('button', { name: '3-5' }));
    click('Continuar');
    click('«Alguien de dentro me recomienda»');
    click('«Llego a la final y se lo dan a otro»');
    click('«En inglés me bloqueo y no sé venderme»');
    click('Continuar');
    answerToResult('1.500-3.000 €', { current: '25-40.000 €', target: '40-60.000 €' });

    await screen.findByRole('heading', { level: 1, name: /^Tu perfil interesa, pero no cierras/ });
    expect(screen.getByText('«Me llaman, pero nunca me eligen»')).toBeVisible();
    expect(screen.getByText(/^Has tenido 3-5 entrevistas en 3 meses/)).toBeVisible();
    expect(screen.getByText(/^Tu objetivo está unos 17\.500 € por encima de lo que cobras\./)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Quiero TŌPTĒCH Pro' })).toHaveAttribute(
      'href',
      '/pricing?plan=pro&utm_source=newsletter&utm_campaign=oct',
    );
    expect(screen.getAllByRole('link', { name: /^Empezar gratis con / }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /llamada/ })).not.toBeInTheDocument();
  });
});
