import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ScoreSection } from '@/app/[locale]/(app)/brand-boost/_components/result-sections/score-section';
import type { LinkedInReviewResponse } from '@/lib/types';

/**
 * Regression: the model intermittently omits `subscores`, which used to render
 * the "Desglose de puntuación" blank (undefined width + no number) in the live
 * view. The component must always floor each subscore to a finite number so the
 * breakdown shows `0/100` instead of nothing  -  parity with the history view.
 *
 * (next-intl is globally mocked in tests/setup.ts to echo the key, so labels
 * like "impressionLabel" appear verbatim in the DOM.)
 */
const base: LinkedInReviewResponse = {
  overallScore: 58,
  sevenSecondVerdict: 'x',
  subscores: { firstImpression: 68, recruiterAppeal: 52, keywordOptimization: 45 },
  sections: [],
  keywordAnalysis: { found: [], missing: [], tip: '' },
  quickWins: [],
} as unknown as LinkedInReviewResponse;

/** Normalized single-line text of the rendered tree, for split-text-node assertions. */
const flatText = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ');

/** Every rendered bar width, e.g. ["68%", "52%", "45%"]. */
const barWidths = (el: HTMLElement): string[] =>
  Array.from(el.querySelectorAll<HTMLElement>('div[style*="width"]')).map((b) => b.style.width);

describe('ScoreSection subscores', () => {
  it('renders real subscores when present', () => {
    const { container } = render(<ScoreSection result={base} />);
    const text = flatText(container);
    expect(text).toContain('firstImpression68/100');
    expect(text).toContain('recruiterAppeal52/100');
    expect(text).toContain('68/100');
    expect(text).toContain('45/100');
    expect(barWidths(container)).toEqual(expect.arrayContaining(['68%', '52%', '45%']));
  });

  it('never renders blank when subscores is undefined (falls back to 0)', () => {
    const result = { ...base, subscores: undefined } as unknown as LinkedInReviewResponse;
    const { container } = render(<ScoreSection result={result} />);
    const text = flatText(container);

    // Bars must show 0/100, never a dangling " /100"
    expect(text).toContain('0/100');
    expect(text).not.toMatch(/\s\/100/);
    expect(text).toContain('firstImpression0/100');
    expect(text).toContain('recruiterAppeal0/100');
  });

  it('floors partial / non-numeric subscores to 0 field-by-field', () => {
    const result = {
      ...base,
      subscores: { firstImpression: 70 } as unknown as LinkedInReviewResponse['subscores'],
    } as LinkedInReviewResponse;
    const { container } = render(<ScoreSection result={result} />);
    const text = flatText(container);

    expect(text).toContain('70/100'); // present kept
    expect(text).toContain('0/100'); // missing → 0
    expect(text).toContain('firstImpression70/100');
  });

  it('gives every bar a finite width percentage (never "undefined%")', () => {
    const result = { ...base, subscores: undefined } as unknown as LinkedInReviewResponse;
    const { container } = render(<ScoreSection result={result} />);
    const widths = barWidths(container);
    expect(widths.length).toBeGreaterThan(0);
    widths.forEach((w) => expect(w).toMatch(/^\d+%$/));
  });
});
