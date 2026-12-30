import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Id } from '../../../../convex/_generated/dataModel';
import { NextIntlClientProvider } from 'next-intl';
import es from '../../../../messages/es.json';
import { renderWithIntl } from '../landing/intl-harness';

const convex = vi.hoisted(() => ({
  fitResult: undefined as Record<string, unknown> | null | undefined,
  remaining: undefined as number | null | undefined,
  jobStatus: undefined as Record<string, unknown> | undefined,
  activeJob: null as Record<string, unknown> | null | undefined,
  activeArgs: [] as unknown[],
}));

// Real locale files, so the assertions read the Spanish copy that ships.
vi.mock('next-intl', async (importOriginal) => importOriginal());
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: () => vi.fn(),
  useQuery: (ref: unknown, args: unknown) => {
    if (args === 'skip') return undefined;
    switch (getFunctionName(ref as never)) {
      case 'jobFitResults:getByJobApplication':
        return convex.fitResult;
      case 'billing:getMyEntitlements':
        return convex.remaining === undefined ? undefined : { remainingByFeature: { jobFit: convex.remaining } };
      case 'aiJobs:getStatus':
        return convex.jobStatus;
      case 'aiJobs:getLatestActive':
        convex.activeArgs.push(args);
        return convex.activeJob;
      default:
        return undefined;
    }
  },
}));

import { JobFitSection } from '@/components/applications/job-fit-section';

const jobId = 'j1' as Id<'jobApplications'>;

function fit(dimensions: { key: string; score: number; reasoning: string }[]) {
  return {
    overallScore: 72,
    recommendation: 'apply',
    recommendationReasoning: 'Encaja con lo que pide.',
    dimensions,
    gaps: ['Falta Kubernetes'],
    strengths: ['React → 4 años en Glovo'],
  };
}

beforeEach(() => {
  convex.fitResult = null;
  convex.remaining = 3;
  convex.jobStatus = undefined;
  convex.activeJob = null;
  convex.activeArgs = [];
  vi.restoreAllMocks();
});

describe('JobFitSection', () => {
  it('explains each score under its bar, exposed as a meter', () => {
    convex.fitResult = fit([{ key: 'skills_match', score: 80, reasoning: 'Pide React y tu CV muestra 4 años.' }]);
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);

    const meter = screen.getByRole('meter', { name: 'Aptitudes técnicas: 80 de 100' });
    expect(meter).toHaveAttribute('aria-valuenow', '80');
    expect(meter).toHaveAttribute('aria-valuemin', '0');
    expect(meter).toHaveAttribute('aria-valuemax', '100');
    expect(screen.getByText('Pide React y tu CV muestra 4 años.')).toBeInTheDocument();
    expect(screen.getByText('Carencias')).toBeInTheDocument();
  });

  it('shows why a dimension has no score and sends preference gaps to Self Mapping', () => {
    convex.fitResult = fit([
      { key: 'compensation_fit', score: -1, reasoning: 'No has dicho qué salario buscas.' },
      { key: 'skills_match', score: -1, reasoning: 'Sin CV no se pueden comparar los skills.' },
    ]);
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);

    expect(screen.queryByText('Sin datos')).not.toBeInTheDocument();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    const compensation = screen.getByText('No has dicho qué salario buscas.').closest('li')!;
    expect(within(compensation).getByRole('link', { name: 'Añádelo en Self Mapping' })).toHaveAttribute(
      'href',
      '/self-mapping',
    );
    // CV-based dimensions are not fixed in Self Mapping.
    const skills = screen.getByText('Sin CV no se pueden comparar los skills.').closest('li')!;
    expect(within(skills).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows the uses left before the first analysis', () => {
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);
    expect(screen.getByRole('button', { name: 'Analizar compatibilidad' })).toBeEnabled();
    expect(screen.getByText('Gasta 1 de los 3 análisis que te quedan')).toBeInTheDocument();
  });

  it('shows no count on an unlimited plan', () => {
    convex.remaining = null;
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);
    expect(screen.queryByText(/análisis · consume 1/)).not.toBeInTheDocument();
  });

  it('offers the plans instead of the button when no uses are left', () => {
    convex.remaining = 0;
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);
    expect(screen.queryByRole('button', { name: 'Analizar compatibilidad' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute('href', '/pricing');
  });

  it('turns the plan refusal (403) into the plan message with a link to pricing', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          code: 'plan_limit',
          error: 'Esta herramienta no está disponible en tu plan actual.',
        }),
        {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    const user = userEvent.setup();
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);

    await user.click(screen.getByRole('button', { name: 'Analizar compatibilidad' }));

    expect(
      await screen.findByText('Ya has usado todos los análisis de compatibilidad de tu plan.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute('href', '/pricing');
    expect(screen.queryByText('Esta herramienta no está disponible en tu plan actual.')).not.toBeInTheDocument();
  });

  it('shows the job state, elapsed time and expected duration while it runs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, jobId: 'ai1' }), { status: 200 }),
    );
    convex.jobStatus = { status: 'processing', createdAt: Date.now() - 5_000 };
    const user = userEvent.setup();
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);

    await user.click(screen.getByRole('button', { name: 'Analizar compatibilidad' }));

    const status = await screen.findByRole('status');
    expect(within(status).getByText('Analizando')).toBeInTheDocument();
    expect(within(status).getByText(/^Tiempo transcurrido: 00:0[5-6]$/)).toBeInTheDocument();
    expect(within(status).getByText('Suele tardar entre 10 y 30 segundos')).toBeInTheDocument();
  });

  it('resumes a fit already running for this application instead of offering a second run', () => {
    convex.activeJob = { jobId: 'ai1', status: 'processing', createdAt: Date.now() };
    convex.jobStatus = { status: 'processing', createdAt: Date.now() - 5_000 };
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);

    expect(convex.activeArgs).toContainEqual({ type: 'jobFit', jobApplicationId: jobId });
    expect(within(screen.getByRole('status')).getByText('Analizando')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Analizar compatibilidad' })).not.toBeInTheDocument();
  });

  it('keeps the resumed job once it settles, so its failure is shown', () => {
    convex.activeJob = { jobId: 'ai1', status: 'processing', createdAt: Date.now() };
    convex.jobStatus = { status: 'processing', createdAt: Date.now() };
    const { rerender } = renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);
    convex.activeJob = null;
    convex.jobStatus = { status: 'failed', createdAt: Date.now() };
    rerender(
      <NextIntlClientProvider locale="es" messages={es} timeZone="Europe/Madrid">
        <JobFitSection jobId={jobId} hasJobDescription />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('No se pudo completar el análisis')).toBeInTheDocument();
  });

  it('offers no analysis until it knows whether one is already running', () => {
    convex.activeJob = undefined;
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);
    expect(screen.queryByRole('button', { name: 'Analizar compatibilidad' })).not.toBeInTheDocument();
  });

  it.each([
    { status: 500, body: { error: 'Error al iniciar el análisis de compatibilidad' }, copy: 'Analysis failed' },
    {
      status: 429,
      body: { error: 'Demasiadas solicitudes' },
      copy: 'Too many requests in a row. Try again in a few minutes.',
    },
    { status: 404, body: { error: 'Candidatura no encontrada' }, copy: 'We could not find this application.' },
    {
      status: 401,
      body: { success: false, error: 'No autorizado' },
      copy: 'Your session has expired. Please sign in again.',
    },
  ])('shows localized copy, never the server text, for a $status', async ({ status, body, copy }) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));
    const user = userEvent.setup();
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />, 'en');

    await user.click(screen.getByRole('button', { name: 'Check fit' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(copy);
    expect(screen.queryByText(new RegExp(body.error))).not.toBeInTheDocument();
  });

  it('disables Retry while the new run is being requested', async () => {
    convex.activeJob = { jobId: 'ai1', status: 'processing', createdAt: Date.now() };
    convex.jobStatus = { status: 'failed', createdAt: Date.now() };
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />);

    const retry = screen.getByRole('button', { name: 'Reintentar' });
    await user.click(retry);

    expect(retry).toBeDisabled();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});
