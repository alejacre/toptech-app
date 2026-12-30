import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
  useLocale: () => 'es',
}));

import { VoiceCallScreen, type VoiceCallScreenProps } from '@/components/voice-interview/voice-call-screen';

function renderScreen(overrides: Partial<VoiceCallScreenProps> = {}) {
  const props: VoiceCallScreenProps = {
    status: 'live',
    error: null,
    micIssue: null,
    company: 'amazon',
    role: 'Product Manager',
    captions: [],
    elapsedSeconds: 75,
    plannedSeconds: 900,
    muted: false,
    textOnly: false,
    interviewerState: 'listening',
    liveFeedback: false,
    coachVisible: true,
    coachTips: [],
    onToggleCoach: vi.fn(),
    getLevel: () => 0,
    onToggleMute: vi.fn(),
    onEnd: vi.fn(),
    onCancel: vi.fn(),
    onSendTyped: vi.fn(() => true),
    onRetry: vi.fn(),
    onContinueInText: vi.fn(),
    onBackToSetup: vi.fn(),
    ...overrides,
  };
  render(<VoiceCallScreen {...props} />);
  return props;
}

describe('VoiceCallScreen', () => {
  it('shows the connecting state with a way to cancel', () => {
    const props = renderScreen({ status: 'connecting', plannedSeconds: 0, elapsedSeconds: 0 });
    expect(screen.getByRole('status').textContent).toContain('connecting');
    fireEvent.click(screen.getAllByRole('button', { name: /^cancel$/ })[0]);
    expect(props.onCancel).toHaveBeenCalled();
    // Controls that need a live call are disabled.
    expect(screen.getAllByRole('button', { name: /^mute$/ }).every((b) => (b as HTMLButtonElement).disabled)).toBe(
      true,
    );
  });

  it('shows the interviewer, the clock, live captions and the call controls', () => {
    const props = renderScreen({
      captions: [
        { id: 'a1', speaker: 'interviewer', text: 'Háblame de ti.', final: true },
        { id: 'u1', speaker: 'candidate', text: 'Soy ingeniera', final: false },
        { id: 'u2', speaker: 'candidate', text: '', final: false },
      ],
    });

    expect(screen.getByRole('status').textContent).toContain('live');
    expect(screen.getByRole('heading', { name: 'interviewerName' })).toBeTruthy();
    expect(screen.getByText(/interviewerAt:\{"company":"Amazon"\}/)).toBeTruthy();
    expect(screen.getAllByText('roleLine:{"role":"Product Manager"}').length).toBeGreaterThan(0);
    expect(screen.getByText(/clock:\{"elapsed":"01:15","planned":"15:00"\}/)).toBeTruthy();
    expect(screen.getByText('timeLeft:{"minutes":14}')).toBeTruthy();

    const log = screen.getByRole('log');
    // Finished turns are announced from a separate polite region (LiveCaptions), not the streaming log.
    expect(log.getAttribute('aria-live')).toBe('off');
    expect(log.querySelectorAll('li')).toHaveLength(2);
    expect(log.textContent).toContain('Háblame de ti.');

    fireEvent.click(screen.getAllByRole('button', { name: /^mute$/ })[0]);
    expect(props.onToggleMute).toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'endCallLabel' })[0]);
    expect(props.onEnd).toHaveBeenCalled();
  });

  it('opens the "type instead" box and sends the typed answer', () => {
    const props = renderScreen();
    expect(screen.queryByLabelText('typeLabel')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'typeInsteadLabel' })[0]);
    const field = screen.getByLabelText('typeLabel');
    fireEvent.change(field, { target: { value: 'Mi respuesta escrita' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(props.onSendTyped).toHaveBeenCalledWith('Mi respuesta escrita');
    expect((field as HTMLTextAreaElement).value).toBe('');
  });

  it('shows the muted state', () => {
    renderScreen({ muted: true });
    expect(screen.getByText('muted')).toBeTruthy();
    const unmute = screen.getAllByRole('button', { name: /^unmute$/ })[0];
    expect(unmute.getAttribute('aria-pressed')).toBe('true');
  });

  it('in text mode keeps the answer box open and hides the microphone controls', () => {
    renderScreen({ textOnly: true });
    expect(screen.getByText('textModeNote')).toBeTruthy();
    expect(screen.getByLabelText('typeLabel')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^mute$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'typeClose' })).toBeNull();
  });

  it('explains a blocked microphone and offers to retry or continue in writing', () => {
    const props = renderScreen({ status: 'mic-denied', micIssue: 'denied' });
    expect(screen.getByRole('heading', { name: 'micDeniedTitle' })).toBeTruthy();
    expect(screen.getByText('micDeniedBody')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'micRetry' }));
    fireEvent.click(screen.getByRole('button', { name: 'continueInText' }));
    expect(props.onRetry).toHaveBeenCalled();
    expect(props.onContinueInText).toHaveBeenCalled();
  });

  it('tells apart a missing microphone', () => {
    renderScreen({ status: 'mic-denied', micIssue: 'unavailable' });
    expect(screen.getByRole('heading', { name: 'micUnavailableTitle' })).toBeTruthy();
  });

  it('shows a reconnecting notice', () => {
    renderScreen({ status: 'reconnecting' });
    expect(screen.getByText('reconnectingNote')).toBeTruthy();
  });

  it('links to the plans when the minutes ran out', () => {
    renderScreen({ status: 'failed', error: 'NO_MINUTES' });
    expect(screen.getByRole('alert').textContent).toBe('errors.NO_MINUTES');
    expect(screen.getByRole('link', { name: 'seePlans' }).getAttribute('href')).toBe('/pricing');
  });

  it('offers a retry after a connection failure', () => {
    const props = renderScreen({ status: 'failed', error: 'CONNECTION_FAILED' });
    expect(screen.getByRole('alert').textContent).toBe('errors.CONNECTION_FAILED');
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'backToSetup' }));
    expect(props.onRetry).toHaveBeenCalled();
    expect(props.onBackToSetup).toHaveBeenCalled();
  });

  it('uses the typed company name for other companies', () => {
    renderScreen({ company: 'general', companyName: 'Glovo' });
    expect(screen.getByText(/interviewerAt:\{"company":"Glovo"\}/)).toBeTruthy();
  });

  it('says what Marina is doing', () => {
    renderScreen({ interviewerState: 'thinking' });
    expect(screen.getByText('stateThinking')).toBeTruthy();
  });

  it('marks the caption still being spoken', () => {
    renderScreen({ captions: [{ id: 'a1', speaker: 'interviewer', text: 'Cuéntame', final: false }] });
    expect(screen.getByRole('log').textContent).toContain('captionLive');
  });

  it('shows the coach control and tips only when the call started with live feedback', () => {
    const onToggleCoach = vi.fn();
    renderScreen({
      liveFeedback: true,
      onToggleCoach,
      coachTips: [{ turnIndex: 1, question: 'q', text: 'Da una cifra concreta.', streaming: false }],
    });
    expect(screen.getAllByText('Da una cifra concreta.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('coachLabel').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'coachToggleLabel' })[0]);
    expect(onToggleCoach).toHaveBeenCalled();
  });

  it('hides the coach when it is toggled off or the call has no live feedback', () => {
    renderScreen({
      liveFeedback: true,
      coachVisible: false,
      coachTips: [{ turnIndex: 1, question: '', text: 'Tip', streaming: false }],
    });
    expect(screen.queryByText('Tip')).toBeNull();
  });

  it('has no coach control without live feedback', () => {
    renderScreen();
    expect(screen.queryByRole('button', { name: 'coachToggleLabel' })).toBeNull();
  });
});
