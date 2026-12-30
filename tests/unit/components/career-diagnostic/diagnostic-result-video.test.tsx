import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithIntl } from '../landing/intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

import { DiagnosticResultView } from '@/components/career-diagnostic/diagnostic-result';
import { SEGMENT_VIDEO_IDS, getDiagnosticCopy } from '@/lib/career-diagnostic/copy';
import { SEGMENTS } from '@/lib/career-diagnostic/engine';

const copy = getDiagnosticCopy('es');

describe('DiagnosticResultView video', () => {
  it('has a YouTube id for every segment', () => {
    expect(SEGMENT_VIDEO_IDS).toEqual({
      A: 'dn0GBXYdUdw',
      B: 'B072zjA3U5g',
      C: 'My_U2ND-CVo',
      D: '81_wRxNHZEs',
      E: '7uoyUJ-GwB8',
      M: '2JoMHYh07ew',
    });
    for (const id of Object.values(SEGMENT_VIDEO_IDS)) expect(id).toMatch(/^[\w-]{11}$/);
  });

  it.each(SEGMENTS)('loads nothing from YouTube for %s until play is pressed, then embeds it', (segment) => {
    const { container } = renderWithIntl(
      <DiagnosticResultView copy={copy} segment={segment} answers={[]} origin={{}} />,
    );

    // A local poster and a play button only: no iframe, no YouTube image.
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.innerHTML).not.toMatch(/youtube|ytimg/);
    expect(screen.getByRole('heading', { level: 2, name: copy.result.videoTitle })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: `${copy.result.videoPlayLabel}: ${copy.result.videoTitle}` }));

    const player = screen.getByTitle(copy.result.videoTitle);
    expect(player.tagName).toBe('IFRAME');
    expect(player).toHaveAttribute(
      'src',
      `https://www.youtube-nocookie.com/embed/${SEGMENT_VIDEO_IDS[segment]}?autoplay=1&rel=0&modestbranding=1`,
    );
  });

  it('sells the Pro plan with the campaign kept, never a session', () => {
    renderWithIntl(
      <DiagnosticResultView
        copy={copy}
        segment="M"
        answers={[]}
        origin={{ utm_source: 'newsletter', utm_campaign: 'bf' }}
      />,
    );

    expect(screen.getByRole('link', { name: 'Quiero TŌPTĒCH Pro' })).toHaveAttribute(
      'href',
      '/pricing?plan=pro&utm_source=newsletter&utm_campaign=bf',
    );
    expect(screen.queryByText(/sesión|llamada/i)).not.toBeInTheDocument();
  });
});
