import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LinkedInReviewResponse } from '@/lib/types';

vi.mock('@/components/shared/download-pdf-button', () => ({ DownloadPdfButton: () => <button>pdf</button> }));
vi.mock('@/components/shared/contextual-feedback', () => ({ ContextualFeedback: () => <p>feedback</p> }));
vi.mock('@/components/shared/free-preview-lock', () => ({
  FreePreviewUpsell: ({ title }: { title: string }) => <p>{title}</p>,
  LockedSlot: ({ label }: { label: string }) => <p>{label}</p>,
}));

import { LinkedInResults } from '@/app/[locale]/(app)/brand-boost/_components/linkedin-results';

const review = {
  overallScore: 62,
  sevenSecondVerdict: 'Se entiende el rol',
  subscores: { firstImpression: 58, recruiterAppeal: 64, keywordOptimization: 61 },
  sections: [{ name: 'Titular', score: 55, goods: ['Claro'], issues: [], suggestions: [] }],
  keywordAnalysis: { found: ['React'], missing: ['Mentoring'], tip: 'Añade las que faltan' },
  quickWins: [{ action: 'Cambia el titular', time: '5 min', impact: 'high' }],
} as unknown as LinkedInReviewResponse;

describe('LinkedInResults', () => {
  it('opens on the score, the verdict and the quick wins, with the rest one tap away', async () => {
    render(<LinkedInResults result={review} onReset={vi.fn()} />);
    expect(screen.getByText('Se entiende el rol')).toBeVisible();
    expect(screen.getByText('Cambia el titular')).toBeVisible();

    const keywords = screen.getByRole('button', { name: 'keywords' });
    expect(keywords).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Añade las que faltan')).not.toBeVisible();
    await userEvent.click(keywords);
    expect(screen.getByText('Añade las que faltan')).toBeVisible();
  });

  it('hides the parts the review does not have', () => {
    render(<LinkedInResults result={review} onReset={vi.fn()} />);
    for (const absent of ['rewrites', 'benchmarks', 'visualAnalysis', 'networkingTips']) {
      expect(screen.queryByRole('button', { name: absent })).toBeNull();
    }
  });

  it('shows a free review what Pro adds instead of empty blocks', () => {
    render(<LinkedInResults result={review} onReset={vi.fn()} freePreview={{ lockedCount: 2 }} />);
    expect(screen.getByText('Cambia el titular')).toBeVisible();
    expect(screen.getByText('locked.rewrites')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'keywords' })).toBeNull();
  });

  it('asks for feedback on a fresh review only, and goes back from a saved one', async () => {
    const onReset = vi.fn();
    const { rerender } = render(<LinkedInResults result={review} onReset={onReset} />);
    expect(screen.getByText('feedback')).toBeInTheDocument();

    rerender(<LinkedInResults result={review} onReset={onReset} isHistoryView />);
    expect(screen.queryByText('feedback')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'back' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
