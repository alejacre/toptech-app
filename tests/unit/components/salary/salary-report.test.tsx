import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SalaryFormData, SalaryInsightsResponse } from '@/lib/types';

vi.mock('@/components/shared/download-pdf-button', () => ({ DownloadPdfButton: () => <button>pdf</button> }));
vi.mock('@/components/shared/contextual-feedback', () => ({ ContextualFeedback: () => <p>feedback</p> }));

import { SalaryReport } from '@/app/[locale]/(app)/salary/_components/salary-report';

const result = {
  baseRange: { low: 42_000, median: 48_000, high: 54_000 },
  totalCompRange: { low: 44_000, high: 61_000 },
  byCompanyType: [{ type: 'Startup', baseRange: { low: 40_000, high: 50_000 }, notes: 'Con acciones' }],
  negotiationTips: ['Pide el tramo alto'],
  marketContext: 'Mercado estable',
  narrative: 'Aporto ocho años',
  disclaimer: 'Orientativo',
} as unknown as SalaryInsightsResponse;
const formData = {
  role: 'Frontend',
  location: 'Madrid',
  countryCode: 'ES',
  currencyCode: 'EUR',
  payPeriod: 'annual',
  locale: 'es',
} as unknown as SalaryFormData;

describe('SalaryReport', () => {
  it('opens on the range and the negotiation tips, with the rest one tap away', async () => {
    render(<SalaryReport result={result} formData={formData} onReset={vi.fn()} />);
    expect(screen.getByText('Pide el tramo alto')).toBeVisible();
    expect(screen.getByText('Mercado estable')).not.toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'marketContext' }));
    expect(screen.getByText('Mercado estable')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'byCompanyType' }));
    expect(screen.getByText('Con acciones')).toBeVisible();
  });

  it('keeps the PDF on a saved analysis and asks no feedback there', () => {
    render(<SalaryReport result={result} formData={formData} onReset={vi.fn()} isHistoryView />);
    expect(screen.getByRole('button', { name: 'pdf' })).toBeInTheDocument();
    expect(screen.queryByText('feedback')).toBeNull();
    expect(screen.getByRole('button', { name: 'back' })).toBeInTheDocument();
  });
});
