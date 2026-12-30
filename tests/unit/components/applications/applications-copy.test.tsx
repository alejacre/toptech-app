import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Id } from '../../../../convex/_generated/dataModel';
import { renderWithIntl, type TestLocale } from '../landing/intl-harness';

const convex = vi.hoisted(() => ({ fitResult: undefined as Record<string, unknown> | undefined }));

// Real locale files: applications-tracker.test.tsx echoes keys, so a missing key passes there.
vi.mock('next-intl', async (importOriginal) => importOriginal());
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useMutation: () => vi.fn(),
  useQuery: (ref: unknown) => {
    const name = getFunctionName(ref as never);
    if (name === 'jobFitResults:getByJobApplication') return convex.fitResult;
    // No fit running for the application.
    return name === 'aiJobs:getLatestActive' ? null : undefined;
  },
}));
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => vi.fn() }));

import { ApplicationsTracker } from '@/components/applications/applications-tracker';
import { JobFitSection } from '@/components/applications/job-fit-section';

beforeEach(() => {
  convex.fitResult = undefined;
});

function EmptyTracker() {
  const [formOpen, setFormOpen] = useState(false);
  return (
    <ApplicationsTracker
      jobs={[]}
      filter="all"
      onFilterChange={() => {}}
      formOpen={formOpen}
      onFormOpenChange={setFormOpen}
      openJobId={null}
      onOpenJob={() => {}}
    />
  );
}

describe('ApplicationsTracker import toggle copy', () => {
  it.each<[TestLocale, string, string]>([
    ['es', 'Añadir oferta', 'Pegar texto'],
    ['en', 'Add job', 'Paste text'],
    ['fr', 'Ajouter une offre', 'Coller le texte'],
    ['it', 'Aggiungi offerta', 'Incolla testo'],
  ])('%s labels the URL and text import modes', async (locale, addOffer, pasteText) => {
    const user = userEvent.setup();
    renderWithIntl(<EmptyTracker />, locale);

    await user.click(screen.getByRole('button', { name: addOffer }));

    expect(screen.getByRole('button', { name: 'URL' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: pasteText })).toBeInTheDocument();
  });
});

describe('JobFitSection copy', () => {
  const jobId = 'j1' as Id<'jobApplications'>;

  it.each<
    [TestLocale, { needsDescription: string; analyze: string; reanalyze: string; strengths: string; gaps: string }]
  >([
    [
      'es',
      {
        needsDescription: 'Añade la descripción del puesto para analizar tu compatibilidad.',
        analyze: 'Analizar compatibilidad',
        reanalyze: 'Analizar de nuevo',
        strengths: 'Fortalezas',
        gaps: 'Carencias',
      },
    ],
    [
      'en',
      {
        needsDescription: 'Add the job description to check your fit.',
        analyze: 'Check fit',
        reanalyze: 'Analyse again',
        strengths: 'Strengths',
        gaps: 'Gaps',
      },
    ],
    [
      'fr',
      {
        needsDescription: 'Ajoute la description du poste pour analyser ta compatibilité.',
        analyze: 'Analyser la compatibilité',
        reanalyze: 'Analyser à nouveau',
        strengths: 'Forces',
        gaps: 'Lacunes',
      },
    ],
    [
      'it',
      {
        needsDescription: 'Aggiungi la descrizione del ruolo per analizzare la tua compatibilità.',
        analyze: 'Analizza compatibilità',
        reanalyze: 'Analizza di nuovo',
        strengths: 'Punti di forza',
        gaps: 'Lacune',
      },
    ],
  ])('%s names each fit step in its language', (locale, copy) => {
    const noDescription = renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription={false} />, locale);
    expect(screen.getByText(copy.needsDescription)).toBeInTheDocument();
    noDescription.unmount();

    const noResult = renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />, locale);
    expect(screen.getByRole('button', { name: copy.analyze })).toBeInTheDocument();
    noResult.unmount();

    convex.fitResult = {
      overallScore: 72,
      recommendation: 'apply',
      recommendationReasoning: 'Placeholder reasoning',
      dimensions: [],
      gaps: ['Placeholder gap'],
      strengths: ['Placeholder strength'],
    };
    renderWithIntl(<JobFitSection jobId={jobId} hasJobDescription />, locale);
    expect(screen.getByText(copy.strengths)).toBeInTheDocument();
    expect(screen.getByText(copy.gaps)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.reanalyze })).toBeInTheDocument();
  });
});
