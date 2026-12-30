import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CallEndScreen } from '@/components/voice-interview/call-end-screen';

const transcript = [
  { speaker: 'interviewer' as const, text: 'Cuéntame un reto.' },
  { speaker: 'candidate' as const, text: 'Migré el sistema de pagos.' },
];

describe('CallEndScreen', () => {
  it('keeps the transcript visible while the feedback is prepared', () => {
    render(
      <CallEndScreen
        phase="preparing"
        transcript={transcript}
        seconds={312}
        onRetryAnalysis={vi.fn()}
        onNewInterview={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('preparingTitle');
    expect(screen.getByText('Migré el sistema de pagos.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers a new interview when there was nothing to analyze', () => {
    const onNewInterview = vi.fn();
    render(
      <CallEndScreen
        phase="noAnswers"
        transcript={[]}
        seconds={0}
        onRetryAnalysis={vi.fn()}
        onNewInterview={onNewInterview}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('noAnswersTitle');
    fireEvent.click(screen.getByRole('button', { name: 'newInterview' }));
    expect(onNewInterview).toHaveBeenCalled();
  });

  it('retries a failed analysis', () => {
    const onRetryAnalysis = vi.fn();
    render(
      <CallEndScreen
        phase="analysisFailed"
        transcript={transcript}
        seconds={60}
        onRetryAnalysis={onRetryAnalysis}
        onNewInterview={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /retryAnalysis/ }));
    expect(onRetryAnalysis).toHaveBeenCalled();
  });
});
