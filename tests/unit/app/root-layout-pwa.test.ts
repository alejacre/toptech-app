// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { metadata, viewport } from '@/app/layout';

describe('root layout install metadata', () => {
  it('draws edge to edge under the notch while keeping pinch-zoom (WCAG 1.4.4)', () => {
    expect(viewport.viewportFit).toBe('cover');
    expect(viewport.width).toBe('device-width');
    expect(viewport.maximumScale).toBeUndefined();
    expect(viewport.userScalable).not.toBe(false);
  });

  it('tints the browser and status bar with the page background in light and dark mode', () => {
    expect(viewport.themeColor).toEqual([
      { media: '(prefers-color-scheme: light)', color: '#fbfaf8' },
      { media: '(prefers-color-scheme: dark)', color: '#1f2023' },
    ]);
  });

  it('stops iOS from turning salaries and figures into phone links', () => {
    expect(metadata.formatDetection).toMatchObject({ telephone: false });
  });
});
