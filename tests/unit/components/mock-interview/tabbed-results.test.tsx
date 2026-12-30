import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

// The PDF export needs a Convex session; it is not what these tests cover.
vi.mock('@/components/shared/download-pdf-button', () => ({ DownloadPdfButton: () => null }));
// Echo keys like the global mock, plus interpolated values so names are visible.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join(',')})` : key,
  useLocale: () => 'es',
}));

import { TabbedResults } from '@/app/[locale]/(app)/mock-interview/_components/tabbed-results';
import type { MockInterviewResponse } from '@/lib/types';

const result = {
  overallScore: 60,
  percentile: 'competitive',
  verdict: 'Solid structure',
  contentAnalysis: { score: 20, relevance: 'r', depth: 'd', examples: 'e', feedback: [] },
  structureAnalysis: { score: 15, starMethod: 'Clear MECE tree', clarity: 'c', flow: 'f', feedback: [] },
  impactAnalysis: { score: 10, metrics: 'm', results: 'r', learnings: 'l', feedback: [] },
  companyFitAnalysis: { score: 15, alignment: 'a', values: [], feedback: [] },
  improvements: [],
  improvedResponse: 'Model answer',
  actionItems: [],
  deliveryTips: '',
} as MockInterviewResponse;

const flatText = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ');

function openTab(label: string): void {
  fireEvent.click(screen.getAllByText(label)[0]);
}

describe('TabbedResults', () => {
  it('reads the structure of a case answer as a framework, graded on the seniority rubric', () => {
    const { container } = render(
      <TabbedResults
        result={result}
        company="bcg"
        onBack={() => {}}
        seniorityLevel="people-manager"
        questionType="case"
      />,
    );

    openTab('steps.structure');

    const text = flatText(container);
    expect(text).toContain('aspects.framework');
    expect(text).not.toContain('aspects.starMethod');
    // People-manager structure is out of 20 (senior would be 25).
    expect(text).toMatch(/15\s*\/\s*20/);
  });

  it('names the typed company in the fit section, keeps the tab in the URL and goes back', () => {
    let left = false;
    const { container } = render(
      <TabbedResults
        result={result}
        company="general"
        companyName="Glovo"
        onBack={() => {
          left = true;
        }}
      />,
    );

    openTab('steps.fit');
    expect(flatText(container)).toContain('alignmentWith(Glovo)');
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('fit');

    fireEvent.click(screen.getAllByText('buttons.back')[0]);
    expect(left).toBe(true);
  });
});
