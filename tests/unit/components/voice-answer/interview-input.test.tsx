import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';

type ConvexCall = (args?: unknown) => Promise<unknown>;

const { mutations, actions, convexClient } = vi.hoisted(() => {
  const actions: Record<string, Mock<ConvexCall>> = {
    'transcription:transcribeAudio': vi.fn<ConvexCall>(),
  };
  return {
    mutations: { 'mockInterviews:generateAudioUploadUrl': vi.fn<ConvexCall>() } as Record<string, Mock<ConvexCall>>,
    actions,
    convexClient: {
      action: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => actions[getFunctionName(ref)](args),
    },
  };
});

// jsdom has no Web Audio: the level meter is faked per test (null = unavailable).
const { levelMeter } = vi.hoisted(() => ({ levelMeter: { start: vi.fn() } }));
vi.mock('@/lib/audio/level-meter', () => ({
  startLevelMeter: (stream: unknown) => levelMeter.start(stream),
}));

vi.mock('convex/react', () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => mutations[getFunctionName(ref)],
  useConvex: () => convexClient,
}));

vi.mock('framer-motion', () => {
  const MOTION_PROPS = ['initial', 'animate', 'exit', 'transition', 'variants'];
  const strip = (props: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(props).filter(([key]) => !MOTION_PROPS.includes(key)));
  return {
    AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
    m: {
      div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
        <div {...strip(props)}>{children}</div>
      ),
    },
  };
});

import { InterviewInput } from '@/components/voice-answer/interview-input';

/* ------------------------------ fakes ------------------------------ */

const micTrack = { stop: vi.fn() };
const micStream = { getTracks: () => [micTrack] };

class FakeMediaRecorder {
  static isTypeSupported = () => true;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(
    readonly stream: typeof micStream,
    options?: { mimeType?: string },
  ) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    // Like the browser: the last chunk and the stop event arrive after stop() returns.
    void Promise.resolve().then(() => {
      this.ondataavailable?.({ data: new Blob(['placeholder-audio'], { type: 'audio/webm' }) });
      this.onstop?.();
    });
  }
}

class FakeSpeechRecognition {
  static last: FakeSpeechRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  constructor() {
    FakeSpeechRecognition.last = this;
  }
  hear(transcript: string) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript, confidence: 1 } }] });
  }
}

const MIN_CHARS = 30;
const WEB_SPEECH_TEXT = 'Placeholder answer heard by Web Speech';
const WHISPER_TEXT = 'Placeholder answer transcribed by Whisper';
const SEGMENTS = [{ start: 0, end: 4, text: WHISPER_TEXT }];
const UPLOAD_URL = 'https://upload.example.test/placeholder';
const QUESTION = { id: 'q1', question: 'Placeholder question?', category: 'general', suggestedTime: '2 min' };

const fetchMock = vi.fn();
const getUserMedia = vi.fn();
const onSubmit = vi.fn();
const generateUploadUrl = mutations['mockInterviews:generateAudioUploadUrl'];
const transcribeAudio = actions['transcription:transcribeAudio'];

beforeEach(() => {
  vi.useFakeTimers();
  FakeSpeechRecognition.last = null;
  generateUploadUrl.mockReset().mockResolvedValue(UPLOAD_URL);
  transcribeAudio
    .mockReset()
    .mockResolvedValue({ transcript: ` ${WHISPER_TEXT} `, segments: SEGMENTS, latencyMs: 420 });
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ storageId: 'storage_1' }) });
  getUserMedia.mockReset().mockResolvedValue(micStream);
  levelMeter.start.mockReset().mockReturnValue(null);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  vi.stubGlobal('SpeechRecognition', FakeSpeechRecognition);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Records a spoken answer for `seconds` and returns the voice submit button. */
async function recordAnswer({ heard = WEB_SPEECH_TEXT, seconds = 12, keepFakeTimers = false } = {}) {
  render(<InterviewInput question={QUESTION} onSubmit={onSubmit} minChars={MIN_CHARS} />);
  const recordButton = within(screen.getByText('tapToRecord').parentElement!).getByRole('button');
  await act(async () => {
    fireEvent.click(recordButton);
  });
  act(() => {
    FakeSpeechRecognition.last?.hear(heard);
  });
  act(() => {
    vi.advanceTimersByTime(seconds * 1000);
  });
  // The recording clock has run; the submit below only awaits promises.
  if (!keepFakeTimers) vi.useRealTimers();
  return screen.getByRole('button', { name: 'analyzeResponse' });
}

/* ------------------------------ tests ------------------------------ */

/** Level samples every 50 ms from [seconds, level] runs. */
function levels(...runs: Array<[seconds: number, level: number]>) {
  const samples: Array<{ t: number; level: number }> = [];
  let t = 0;
  for (const [seconds, level] of runs) {
    for (let index = 0; index < Math.round(seconds / 0.05); index++) {
      samples.push({ t: Math.round(t * 1000) / 1000, level });
      t += 0.05;
    }
  }
  return samples;
}

describe('InterviewInput fluency timing without transcript segments (gpt-transcribe)', () => {
  beforeEach(() => {
    transcribeAudio.mockReset().mockResolvedValue({ transcript: ` ${WHISPER_TEXT} `, segments: [], latencyMs: 420 });
  });

  it('times the fluency metrics from the microphone level sampled while recording', async () => {
    const stop = vi.fn(() => levels([1, 0.002], [4, 0.12], [2, 0.002], [4, 0.12], [1, 0.002]));
    levelMeter.start.mockReturnValue({ stop });
    const submit = await recordAnswer({ seconds: 12 });

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(levelMeter.start).toHaveBeenCalledWith(micStream);
    expect(stop).toHaveBeenCalled();
    const meta = onSubmit.mock.calls[0][2];
    expect(meta.transcriptSegments).toEqual([
      { start: 1, end: 5, text: '' },
      { start: 7, end: 11, text: '' },
    ]);
    expect(meta.fluencyMetrics).toMatchObject({ durationSeconds: 10, longPauses: 1 });
  });

  it('still submits the hosted transcript, without fluency metrics, when Web Audio is unavailable', async () => {
    const submit = await recordAnswer({ seconds: 12 });

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(onSubmit).toHaveBeenCalledWith(WHISPER_TEXT, 'voice', {
      transcriptSource: 'whisper',
      transcriptSegments: [],
      asrLatencyMs: 420,
    });
  });
});

describe('InterviewInput without Web Speech (Firefox)', () => {
  beforeEach(() => {
    vi.stubGlobal('SpeechRecognition', undefined);
    vi.stubGlobal('webkitSpeechRecognition', undefined);
  });

  it('records and submits the hosted transcript, with no live caption', async () => {
    const submit = await recordAnswer();
    expect(submit).toBeEnabled();

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(onSubmit).toHaveBeenCalledWith(
      WHISPER_TEXT,
      'voice',
      expect.objectContaining({ transcriptSource: 'whisper' }),
    );
  });

  it('says the transcription failed instead of submitting nothing', async () => {
    transcribeAudio.mockRejectedValueOnce(new Error('whisper unavailable'));
    const submit = await recordAnswer();

    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByText('errors.speechRecognitionError')).toBeInTheDocument());

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits on its own at the transcription cap, so a long answer is not lost', async () => {
    await recordAnswer({ seconds: 299, keepFakeTimers: true });
    // One tick per second, as in a browser, past the 300 s cap.
    for (let second = 0; second < 10; second++) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    vi.useRealTimers();

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(transcribeAudio).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ durationSeconds: 300 }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      WHISPER_TEXT,
      'voice',
      expect.objectContaining({ transcriptSource: 'whisper' }),
    );
  });

  it('offers only the typed answer where the browser cannot record', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    render(<InterviewInput question={QUESTION} onSubmit={onSubmit} minChars={MIN_CHARS} />);

    expect(screen.getByText('errors.voiceNotSupported')).toBeInTheDocument();
    expect(screen.queryByText('tapToRecord')).toBeNull();
  });
});

describe('InterviewInput voice submit', () => {
  it('submits the Whisper transcript once it reaches the minimum length', async () => {
    const submit = await recordAnswer({ seconds: 12 });

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(fetchMock).toHaveBeenCalledWith(
      UPLOAD_URL,
      expect.objectContaining({ method: 'POST', body: expect.any(Blob) }),
    );
    expect(transcribeAudio).toHaveBeenCalledWith({ storageId: 'storage_1', locale: 'es', durationSeconds: 12 });
    expect(onSubmit).toHaveBeenCalledWith(WHISPER_TEXT, 'voice', {
      transcriptSource: 'whisper',
      transcriptSegments: SEGMENTS,
      asrLatencyMs: 420,
      fluencyMetrics: expect.any(Object),
    });
  });

  it.each([
    {
      failure: 'the upload URL is refused',
      arrange: () => generateUploadUrl.mockRejectedValueOnce(new Error('daily upload limit')),
    },
    {
      failure: 'the audio upload fails',
      arrange: () => fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) }),
    },
    {
      failure: 'the transcription action throws',
      arrange: () => transcribeAudio.mockRejectedValueOnce(new Error('whisper unavailable')),
    },
    {
      failure: 'the transcription result is malformed',
      arrange: () => transcribeAudio.mockResolvedValueOnce({ transcript: WHISPER_TEXT }),
    },
  ])('falls back to the Web Speech transcript when $failure', async ({ arrange }) => {
    arrange();
    const submit = await recordAnswer();

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(onSubmit).toHaveBeenCalledWith(WEB_SPEECH_TEXT, 'voice', { transcriptSource: 'webspeech' });
    expect(screen.queryByText(/^errors\./)).toBeNull();
  });

  it('after 300 s of recording, sends the audio to Whisper', async () => {
    const submit = await recordAnswer({ seconds: 300 });

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(transcribeAudio).toHaveBeenCalledWith(expect.objectContaining({ durationSeconds: 300 }));
    expect(onSubmit).toHaveBeenCalledWith(
      WHISPER_TEXT,
      'voice',
      expect.objectContaining({ transcriptSource: 'whisper' }),
    );
  });

  it('after 301 s of recording, keeps the Web Speech transcript without uploading', async () => {
    const submit = await recordAnswer({ seconds: 301 });

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(generateUploadUrl).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledWith(WEB_SPEECH_TEXT, 'voice', { transcriptSource: 'webspeech' });
  });

  it('keeps the Web Speech transcript when the Whisper text is too short', async () => {
    transcribeAudio.mockResolvedValueOnce({ transcript: 'Too short', segments: [], latencyMs: 300 });
    const submit = await recordAnswer();

    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());

    expect(transcribeAudio).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(WEB_SPEECH_TEXT, 'voice', { transcriptSource: 'webspeech' });
  });

  it('does not let a spoken answer below the minimum be submitted', async () => {
    const submit = await recordAnswer({ heard: 'Too short' });

    expect(submit).toBeDisabled();
  });

  it('runs one transcription and one submission for a double submit', async () => {
    const submit = await recordAnswer();

    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(WHISPER_TEXT, 'voice', expect.anything()));

    expect(transcribeAudio).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('InterviewInput recording lifecycle', () => {
  it('restarts Web Speech when it ends on its own and keeps the transcript and submit live', async () => {
    const submit = await recordAnswer({ keepFakeTimers: true });
    const recognition = FakeSpeechRecognition.last!;
    expect(recognition.start).toHaveBeenCalledTimes(1);

    act(() => {
      recognition.onend?.();
      vi.advanceTimersByTime(0);
    });

    expect(recognition.start).toHaveBeenCalledTimes(2);
    expect(submit).toBeEnabled();
    act(() => {
      recognition.hear('and more after the pause');
    });
    expect(screen.getByText(new RegExp(`${WEB_SPEECH_TEXT}.*and more after the pause`))).toBeInTheDocument();

    vi.useRealTimers();
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  });

  it('stops restarting after a fatal speech error but keeps recording the audio', async () => {
    const submit = await recordAnswer();
    const recognition = FakeSpeechRecognition.last!;

    act(() => {
      recognition.onerror?.({ error: 'not-allowed' });
      recognition.onend?.();
    });

    expect(recognition.start).toHaveBeenCalledTimes(1);
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(WHISPER_TEXT, 'voice', expect.anything()));
  });

  it('backs off between silent restarts and says the live transcript paused once it stops', async () => {
    const submit = await recordAnswer({ keepFakeTimers: true });
    const recognition = FakeSpeechRecognition.last!;

    act(() => {
      recognition.onend?.();
      vi.advanceTimersByTime(0);
    });
    expect(recognition.start).toHaveBeenCalledTimes(2);
    // The next silent end waits before restarting.
    act(() => {
      recognition.onend?.();
      vi.advanceTimersByTime(100);
    });
    expect(recognition.start).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(recognition.start).toHaveBeenCalledTimes(3);
    expect(screen.queryByText('transcriptPaused')).toBeNull();

    act(() => {
      for (let i = 0; i < 20; i++) {
        recognition.onend?.();
        vi.advanceTimersByTime(10_000);
      }
    });

    expect(recognition.start.mock.calls.length).toBeLessThanOrEqual(10);
    expect(screen.getByText('transcriptPaused')).toBeInTheDocument();
    expect(submit).toBeEnabled();
  });

  it('says the live transcript paused after a fatal speech error', async () => {
    await recordAnswer();
    act(() => {
      FakeSpeechRecognition.last!.onerror?.({ error: 'not-allowed' });
      FakeSpeechRecognition.last!.onend?.();
    });
    expect(screen.getByText('transcriptPaused')).toBeInTheDocument();
  });

  it('stops a microphone stream that arrives after unmount', async () => {
    let resolveStream: (stream: typeof micStream) => void = () => undefined;
    getUserMedia.mockReturnValueOnce(new Promise((resolve) => (resolveStream = resolve)));
    micTrack.stop.mockClear();
    const { unmount } = render(
      <InterviewInput question={QUESTION} onSubmit={onSubmit} isSubmitting={false} minChars={MIN_CHARS} />,
    );
    const recordButton = within(screen.getByText('tapToRecord').parentElement!).getByRole('button');
    fireEvent.click(recordButton);
    fireEvent.click(recordButton);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      resolveStream(micStream);
    });

    expect(micTrack.stop).toHaveBeenCalled();
    expect(FakeSpeechRecognition.last).toBeNull();
  });
});
