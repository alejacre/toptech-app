import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MAIN_CONTENT_ID, SkipToContent } from '@/components/shared/skip-to-content';

describe('SkipToContent', () => {
  it('links to the main landmark id used by every shell', () => {
    render(<SkipToContent />);
    const link = screen.getByRole('link', { name: 'skipToContent' });
    expect(link).toHaveAttribute('href', `#${MAIN_CONTENT_ID}`);
    expect(MAIN_CONTENT_ID).toBe('main-content');
  });

  it('stays visually hidden until focused', () => {
    render(<SkipToContent />);
    const link = screen.getByRole('link');
    expect(link).toHaveClass('sr-only');
    expect(link.className).toContain('focus:not-sr-only');
  });
});
