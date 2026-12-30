// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { initialState, reducer, type Action, type Mode } from '@/components/voice-answer/use-interview-input-reducer';

describe('interview input reducer', () => {
  // Question audio (TTS) and transcription must never take over an answer in progress.
  it.each<[Mode, Action, Mode]>([
    ['idle', { type: 'START_SPEAKING' }, 'speaking'],
    ['recording', { type: 'START_SPEAKING' }, 'recording'],
    ['transcribing', { type: 'START_SPEAKING' }, 'transcribing'],
    ['recording', { type: 'START_TRANSCRIBING' }, 'transcribing'],
    ['idle', { type: 'START_TRANSCRIBING' }, 'idle'],
    ['speaking', { type: 'START_TRANSCRIBING' }, 'speaking'],
    ['speaking', { type: 'STOP_SPEAKING' }, 'idle'],
    ['recording', { type: 'STOP_SPEAKING' }, 'recording'],
    ['transcribing', { type: 'STOP_SPEAKING' }, 'transcribing'],
  ])('from %s, %o leaves the input %s', (from, action, to) => {
    expect(reducer({ ...initialState, mode: from }, action).mode).toBe(to);
  });

  it('clears the error when the candidate edits the written answer', () => {
    const next = reducer({ ...initialState, error: 'errors.tooShortText' }, { type: 'SET_TEXT', text: 'Placeholder' });
    expect(next).toMatchObject({ textResponse: 'Placeholder', error: null });
  });
});
