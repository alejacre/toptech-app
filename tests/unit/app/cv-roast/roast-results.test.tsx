import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CVRoastResponse } from '@/lib/types';
import type { Id } from '../../../../convex/_generated/dataModel';
import { renderWithIntl } from '../../components/landing/intl-harness';

vi.mock('next-intl', async (orig) => orig());

const pdfButton = vi.fn();
vi.mock('@/components/shared/download-pdf-button', () => ({
  DownloadPdfButton: (props: { payload: { targetRole?: string } }) => {
    pdfButton(props);
    return <button type="button">Descargar PDF</button>;
  },
}));
vi.mock('@/components/shared/contextual-feedback', () => ({ ContextualFeedback: () => null }));
const track = vi.fn();
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => track }));

import { RoastResults } from '@/app/[locale]/(app)/cv-roast/_components/roast-results';

const RESULT: CVRoastResponse = {
  atsScore: { score: 62, keywordsFound: ['SQL'], keywordsMissing: ['Python'], formatIssues: ['Two columns'] },
  overallScore: 58,
  percentile: 'needs_improvement',
  sixSecondVerdict: 'Solid experience, buried under generic bullets',
  sections: [{ name: 'Experience', score: 55, verdict: 'Too vague', current: 'Did things', rewrite: 'Cut cost 20%' }],
  hardTruths: ['No metrics anywhere'],
  quickWins: [
    {
      title: 'Add metrics',
      action: 'Quantify each bullet',
      before: 'Led a team',
      after: 'Led 6 people',
      impact: 'critical',
    },
    { title: 'Trim the summary', action: 'Two lines max', after: 'Data analyst, 5 years', impact: 'medium' },
  ],
  recruiterPerspective: 'I would skim past this one.',
};

const ROAST_ID = 'roast123' as Id<'cvRoasts'>;

function renderResults(overrides: Partial<React.ComponentProps<typeof RoastResults>> = {}) {
  return renderWithIntl(<RoastResults result={RESULT} onReset={vi.fn()} roastId={ROAST_ID} {...overrides} />);
}

describe('RoastResults', () => {
  it('renders the whole result on one page without step navigation', () => {
    renderResults();

    expect(screen.queryByRole('button', { name: /siguiente/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ver resumen/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/paso \d+ de/i)).not.toBeInTheDocument();
    // Every section is on the page as a block, and the score is said once.
    for (const title of [
      'Cambios rápidos',
      'Análisis ATS',
      'Secciones del CV',
      'Verdades duras',
      'Perspectiva del reclutador',
    ]) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }
    expect(screen.queryByText('Resumen del análisis')).not.toBeInTheDocument();
  });

  it('puts the Mi CV call to action and the PDF above the sections', () => {
    renderResults();

    const actions = screen.getByRole('region', { name: 'Qué hacer ahora' });
    const createCv = within(actions).getByRole('link', { name: /crear mi cv desde este análisis/i });
    expect(createCv).toHaveAttribute('href', '/resume-builder?roastId=roast123');
    expect(within(actions).getByRole('button', { name: 'Descargar PDF' })).toBeInTheDocument();
    // Both come before the first section of the page.
    const quickWins = screen.getByRole('heading', { name: 'Cambios rápidos' });
    expect(createCv.compareDocumentPosition(quickWins) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens the existing Mi CV instead of creating another and shows the link offer next to it', () => {
    renderResults({
      resumeDocumentId: 'doc9' as Id<'resumeDocuments'>,
      linkOffer: <p>¿Es para Acme?</p>,
    });

    const actions = screen.getByRole('region', { name: 'Qué hacer ahora' });
    expect(within(actions).getByRole('link', { name: /abrir mi cv/i })).toHaveAttribute('href', '/resume-builder/doc9');
    expect(within(actions).getByText('¿Es para Acme?')).toBeInTheDocument();
  });

  it('shows the quick wins expanded and collapses or expands the other sections', async () => {
    const user = userEvent.setup();
    renderResults();

    // Quick wins: open block, each item expanded.
    expect(screen.getAllByText('Led 6 people').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Data analyst, 5 years').length).toBeGreaterThan(0);

    const ats = screen.getByRole('button', { name: 'Análisis ATS' });
    const hardTruths = screen.getByRole('button', { name: 'Verdades duras' });
    expect(ats).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Secciones del CV' })).toHaveAttribute('aria-expanded', 'true');
    expect(hardTruths).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Perspectiva del reclutador' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    const hardTruthsPanel = document.getElementById(hardTruths.getAttribute('aria-controls')!);
    expect(hardTruthsPanel).not.toBeVisible();
    await user.click(hardTruths);
    expect(hardTruths).toHaveAttribute('aria-expanded', 'true');
    expect(hardTruthsPanel).toBeVisible();
    expect(within(hardTruthsPanel!).getByText('No metrics anywhere')).toBeInTheDocument();

    await user.click(ats);
    expect(ats).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(ats.getAttribute('aria-controls')!)).not.toBeVisible();
  });

  it('passes the target role to the PDF report', () => {
    pdfButton.mockClear();
    renderResults({ targetRole: '  Data Analyst ' });
    expect(pdfButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'cvRoast', payload: expect.objectContaining({ targetRole: 'Data Analyst' }) }),
    );
  });

  it('titles the quick wins and says how much each matters in the user language', () => {
    renderWithIntl(<RoastResults result={RESULT} onReset={vi.fn()} />, 'it');
    expect(screen.getByRole('heading', { name: 'Interventi rapidi' })).toBeInTheDocument();
    expect(screen.getAllByText(/^(Critico|Impatto (alto|medio))$/)).toHaveLength(RESULT.quickWins.length);
    expect(screen.queryByText(/quick wins/)).not.toBeInTheDocument();
  });

  it('marks the rewrites the free plan left out and links to the plans', () => {
    const preview: CVRoastResponse = {
      ...RESULT,
      sections: [{ name: 'Experience', score: 55, verdict: 'Too vague', current: 'Did things' }],
      quickWins: [RESULT.quickWins[0], { ...RESULT.quickWins[1], after: '' }],
    };
    renderResults({
      result: preview,
      freePreview: { lockedCount: 2, lockedQuickWins: [1], lockedSections: [0] },
    });

    expect(screen.getByRole('heading', { name: 'Te quedan 2 reescrituras por ver' })).toBeInTheDocument();
    // The visible rewrite stays; the locked one shows the lock, never text.
    expect(screen.getByText('Led 6 people')).toBeInTheDocument();
    const locks = screen.getAllByText('Reescritura incluida en Pro');
    expect(locks.length).toBeGreaterThanOrEqual(1);
    for (const link of screen.getAllByRole('link', { name: 'Desbloquear' })) {
      expect(link).toHaveAttribute('href', '/pricing');
    }
    expect(track).toHaveBeenCalledWith('paywall_viewed', { surface: 'free_preview', feature: 'cv' });
  });

  it('shows no lock to a paying account', () => {
    renderResults();
    expect(screen.queryByText('Reescritura incluida en Pro')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /reescrituras? por ver/ })).not.toBeInTheDocument();
  });
});
