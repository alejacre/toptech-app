import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useLocale: () => 'es',
  useTranslations: () => Object.assign((key: string) => key, { raw: () => ['insight one', 'insight two'] }),
}));

import {
  BrandBoostSample,
  CoverLetterSample,
  CvRoastSample,
  MockInterviewSample,
  SalarySample,
} from '@/components/auth/guest-preview-samples';

const SAMPLES = [
  ['cv', CvRoastSample],
  ['salary', SalarySample],
  ['linkedin', BrandBoostSample],
  ['interview', MockInterviewSample],
  ['coverLetter', CoverLetterSample],
] as const;

// Each guest preview used to be the same card (icon, title, score, four bullets).
// Now each shows one element of its own result, so the five tools read as five tools.
describe('guest preview samples', () => {
  it.each(SAMPLES)('%s sample shows its own signature visual', (tool, Sample) => {
    const { container } = render(<Sample />);

    const signature = container.querySelector('[data-signature]');
    expect(signature).not.toBeNull();
    expect(signature).toHaveAttribute('data-signature', tool);
  });

  it('gives every tool a different kind of visual', () => {
    const shapes = SAMPLES.map(([, Sample]) => {
      const { container, unmount } = render(<Sample />);
      const shape = container.querySelector('[data-signature]')?.getAttribute('data-shape');
      unmount();
      return shape;
    });
    expect(shapes).toEqual(['score-ring', 'market-curve', 'headline-rewrite', 'transcript', 'letter-excerpt']);
  });

  it.each(SAMPLES)('%s sample is labelled as an example and keeps one heading level', (_tool, Sample) => {
    render(<Sample />);

    expect(screen.getByText('sampleBadge')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });

  it('places the salary sample on the market curve with the guest at P45', () => {
    const { container } = render(<SalarySample />);

    const signature = container.querySelector('[data-signature="salary"]') as HTMLElement;
    expect(signature.querySelector('svg')).not.toBeNull();
    expect(within(signature).getByText(/^Tú:/)).toBeInTheDocument();
  });

  it('scores the CV sample with the shared score ring', () => {
    const { container } = render(<CvRoastSample />);

    expect(container.querySelector('[data-signature="cv"] [role="img"], [data-signature="cv"] svg')).not.toBeNull();
    expect(screen.getByText('42')).toBeInTheDocument();
  });
});
