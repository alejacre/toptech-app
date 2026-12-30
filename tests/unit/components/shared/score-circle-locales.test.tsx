import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl, type TestLocale } from '../landing/intl-harness';

// Real copy: callers that pass no label (CV Roast, Brand Boost) show this default.
vi.mock('next-intl', async (importOriginal) => importOriginal());

import { ScoreCircle } from '@/components/shared/score-circle';

describe('ScoreCircle default label', () => {
  it.each<[TestLocale, string]>([
    ['es', 'de 100'],
    ['en', 'out of 100'],
    ['fr', 'sur 100'],
    ['it', 'su 100'],
  ])('in %s reads "%s"', (locale, label) => {
    renderWithIntl(<ScoreCircle score={72} animate={false} />, locale);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('still lets a caller override or hide it', () => {
    renderWithIntl(<ScoreCircle score={72} animate={false} label="/ 100" />, 'en');
    expect(screen.getByText('/ 100')).toBeInTheDocument();
    expect(screen.queryByText('out of 100')).not.toBeInTheDocument();
  });
});
