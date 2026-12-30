import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RewritesSection } from '@/app/[locale]/(app)/brand-boost/_components/result-sections/rewrites-section';

/**
 * Saved reviews (history view) store each headline as plain text, while a fresh
 * result carries `{ text, focus }`. Both must show the headline text.
 */
describe('RewritesSection headlines', () => {
  it('shows saved plain-text headlines without a focus badge', () => {
    render(<RewritesSection rewrites={{ headlines: ['Data Engineer | dbt & Airflow'], about: '', experience: [] }} />);

    expect(screen.getAllByText('Data Engineer | dbt & Airflow').length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/^(?:search|authority|engagement|undefined)$/)).toEqual([]);
  });

  it('shows fresh headlines with their focus label', () => {
    render(
      <RewritesSection
        rewrites={{
          headlines: [{ text: 'I build reliable data pipelines', focus: 'search' }],
          about: '',
          experience: [],
        }}
      />,
    );

    expect(screen.getAllByText('I build reliable data pipelines').length).toBeGreaterThan(0);
    expect(screen.getAllByText('search').length).toBeGreaterThan(0);
  });
});
