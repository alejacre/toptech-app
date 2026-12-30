import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LiveCaptions } from '@/components/voice-interview/live-captions';
import type { CaptionTurn } from '@/components/voice-interview/lib/captions';

const finished: CaptionTurn = { id: 'a', speaker: 'interviewer', text: 'Cuéntame de ti.', final: true };
const streaming: CaptionTurn = { id: 'b', speaker: 'candidate', text: 'Pues trabajo en', final: false };

describe('LiveCaptions', () => {
  it('does not announce the visible log while text streams', () => {
    render(<LiveCaptions turns={[finished, streaming]} />);

    expect(screen.getByRole('log')).toHaveAttribute('aria-live', 'off');
  });

  it('announces only the latest finished turn, with its speaker', () => {
    const { container, rerender } = render(<LiveCaptions turns={[finished, streaming]} />);
    // The polite region outside the log is what screen readers announce.
    const status = container.querySelector('[aria-live="polite"]');
    expect(status).not.toBeNull();
    expect(status).toHaveTextContent('interviewerName: Cuéntame de ti.');
    expect(status).not.toHaveTextContent('Pues trabajo en');

    rerender(<LiveCaptions turns={[finished, { ...streaming, text: 'Pues trabajo en Glovo.', final: true }]} />);
    expect(status).toHaveTextContent('you: Pues trabajo en Glovo.');
  });
});
