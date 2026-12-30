// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Children, isValidElement, type ReactNode } from 'react';

vi.mock('server-only', () => ({}));

import { SalaryPdf, formatSalary } from '@/lib/pdf/templates/salary-pdf';

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!isValidElement<{ children?: ReactNode }>(node)) return '';
  return Children.toArray(node.props.children).map(collectText).join(' ');
}

describe('salary PDF formatting', () => {
  it('formats annual USD using the US market format', () => {
    expect(formatSalary(125_000, 'USD', 'en', 'US', 'annual')).toBe('$125,000/year');
  });

  it('formats monthly GBP and hourly CHF with their market conventions', () => {
    expect(formatSalary(8_500, 'GBP', 'en', 'GB', 'monthly')).toBe('£8,500/month');
    const swiss = formatSalary(120.5, 'CHF', 'fr', 'CH', 'hourly');
    expect(swiss).toContain('CHF');
    expect(swiss).toContain('120.50');
    expect(swiss).toContain('/heure');
  });

  it('renders current base salary separately from total compensation', () => {
    const document = SalaryPdf({
      result: {
        baseRange: { low: 100_000, median: 120_000, high: 130_000 },
        totalCompRange: { low: 135_000, high: 170_000 },
        byCompanyType: [
          {
            type: 'Product company',
            baseRange: { low: 100_000, high: 130_000 },
            notes: 'Variable compensation is separate.',
          },
        ],
        negotiationTips: ['Anchor on the base range.'],
        marketContext: 'US market context.',
        narrative: 'I will separate base pay from the full package.',
        disclaimer: 'Estimate only.',
      },
      targetRole: 'Staff Engineer',
      countryCode: 'US',
      currencyCode: 'USD',
      payPeriod: 'annual',
      currentSalary: 110_000,
      locale: 'en',
    });
    const text = collectText(document);

    expect(text).toContain('Current base salary');
    expect(text).toContain('$110,000/year');
    expect(text).toContain('Total compensation');
    expect(text).toContain('$135,000/year');
    expect(text).toContain('$170,000/year');
  });
});
