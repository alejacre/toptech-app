import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/voice-interview/audio-level', () => ({ MicMeter: () => null }));

import { MicCheck } from '@/components/voice-interview/mic-check';

const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] };
const getUserMedia = vi.fn();

class FakeAudioContext {
  state = 'running';
  createAnalyser = () => ({ fftSize: 0 });
  createMediaStreamSource = () => ({ connect: vi.fn() });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
}

function deferredStream() {
  let resolve: (value: typeof stream) => void = () => undefined;
  getUserMedia.mockReturnValueOnce(new Promise((r) => (resolve = r)));
  return (value = stream) => resolve(value);
}

beforeEach(() => {
  track.stop.mockClear();
  getUserMedia.mockReset();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
});

afterEach(() => vi.unstubAllGlobals());

describe('MicCheck', () => {
  it('asks for the microphone once on a double tap', () => {
    deferredStream();
    render(<MicCheck />);

    fireEvent.click(screen.getByRole('button', { name: 'micTest' }));
    fireEvent.click(screen.getByRole('button', { name: 'micTest' }));

    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('closes a microphone stream that arrives after unmount', async () => {
    const resolve = deferredStream();
    const { unmount } = render(<MicCheck />);
    fireEvent.click(screen.getByRole('button', { name: 'micTest' }));

    unmount();
    await act(async () => resolve());

    expect(track.stop).toHaveBeenCalled();
  });
});
