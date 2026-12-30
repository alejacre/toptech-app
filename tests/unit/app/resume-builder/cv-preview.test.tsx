import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CvPreview } from '@/app/[locale]/(app)/resume-builder/_components/cv-preview';
import { EMPTY_RESUME_CONTENT } from '@/lib/resume/empty-content';

const content = {
  ...EMPTY_RESUME_CONTENT,
  header: { ...EMPTY_RESUME_CONTENT.header, name: 'Ana Ruiz', headline: 'Frontend Engineer' },
};

describe('CvPreview', () => {
  // The exported Modern PDF has no rule beside the name; the preview must not promise one.
  it('draws the Modern header without a side rule, like the exported PDF', () => {
    render(<CvPreview content={content} documentLocale="es" template="modern" />);

    const name = screen.getByText('Ana Ruiz');
    expect(name.closest('.border-l-4')).toBeNull();
    expect(screen.getByText('Frontend Engineer')).toHaveClass('text-accent-link');
  });
});
