import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { getFunctionName } from 'convex/server';

const { mutations, analytics } = vi.hoisted(() => ({
  mutations: {
    'voiceInterviews:end': vi.fn(async () => ({ usedSeconds: 60 })),
    'voiceInterviews:heartbeat': vi.fn(async () => null),
  } as Record<string, ReturnType<typeof vi.fn>>,
  analytics: {
    mockInterviewStarted: vi.fn(),
    voiceInterviewStarted: vi.fn(),
    voiceInterviewEnded: vi.fn(),
    voiceInterviewMinutesExhausted: vi.fn(),
    voiceInterviewTextFallbackUsed: vi.fn(),
  },
}));

vi.mock('convex/react', () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => mutations[getFunctionName(ref)],
}));
vi.mock('@/lib/analytics', () => ({ analytics }));

import { useVoiceInterviewCall, type VoiceCallConfig } from '@/hooks/use-voice-interview-call';

/* ------------------------------ fakes ------------------------------ */

class FakeChannel {
  readyState = 'open';
  sent: Record<string, unknown>[] = [];
  onmessage: ((message: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close = vi.fn();
  emit(event: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

class FakePeerConnection {
  static last: FakePeerConnection | null = null;
  channel = new FakeChannel();
  iceGatheringState = 'complete';
  connectionState = 'new';
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: { streams: unknown[] }) => void) | null = null;
  addTrack = vi.fn();
  addTransceiver = vi.fn();
  close = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  constructor() {
    FakePeerConnection.last = this;
  }
  createDataChannel() {
    return this.channel;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'offer-sdp' };
  }
  async setLocalDescription(description: { type: string; sdp: string }) {
    this.localDescription = description;
  }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    this.remoteDescription = description;
  }
}

class FakeAudioContext {
  state = 'running';
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  createMediaStreamSource() {
    return { connect: vi.fn() };
  }
  createAnalyser() {
    return {
      fftSize: 512,
      smoothingTimeConstant: 0,
      getFloatTimeDomainData: (buffer: Float32Array) => buffer.fill(0.1),
    };
  }
}

const micTrack = { stop: vi.fn(), enabled: true };
const micStream = { getTracks: () => [micTrack], getAudioTracks: () => [micTrack] };
const getUserMedia = vi.fn();

const config: VoiceCallConfig = {
  company: 'amazon',
  role: 'Product Manager',
  interviewType: 'mixed',
  durationMinutes: 10,
  language: 'es',
};

function sessionResponse(
  status = 201,
  body: unknown = { sessionId: 's1', sdp: 'answer-sdp', reservedSeconds: 420, plannedSeconds: 300 },
) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  FakePeerConnection.last = null;
  micTrack.enabled = true;
  micTrack.stop.mockClear();
  Object.values(mutations).forEach((fn) => fn.mockClear());
  Object.values(analytics).forEach((fn) => fn.mockClear());
  getUserMedia.mockReset().mockResolvedValue(micStream);
  fetchMock.mockReset().mockResolvedValue(sessionResponse());
  vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function startLiveCall(onEnded = vi.fn()) {
  const hook = renderHook(() => useVoiceInterviewCall({ onEnded }));
  await act(async () => {
    await hook.result.current.start(config);
  });
  const pc = FakePeerConnection.last!;
  act(() => {
    pc.channel.emit({ type: 'session.created' });
  });
  return { ...hook, pc, onEnded };
}

/* ------------------------------ tests ------------------------------ */

describe('useVoiceInterviewCall', () => {
  it('connects over WebRTC and lets the interviewer open the conversation', async () => {
    const { result, pc } = await startLiveCall();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/mock-interview/voice/session');
    expect(JSON.parse(init.body)).toEqual({ sdp: 'offer-sdp', ...config });
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'answer-sdp' });
    expect(pc.addTrack).toHaveBeenCalled();

    expect(result.current.status).toBe('live');
    expect(result.current.plannedSeconds).toBe(300);
    expect(pc.channel.sent.map((event) => event.type)).toEqual(['conversation.item.create', 'response.create']);
    expect(analytics.mockInterviewStarted).toHaveBeenCalled();
    expect(analytics.voiceInterviewStarted).toHaveBeenCalledWith({
      language: 'es',
      interviewType: 'mixed',
      durationMinutes: 10,
      company: 'amazon',
      liveFeedback: false,
    });
    // A second session.created does not repeat the opening.
    act(() => {
      pc.channel.emit({ type: 'session.created' });
    });
    expect(pc.channel.sent).toHaveLength(2);
  });

  it('retries a failed first heartbeat within seconds, so the server does not drop a working call', async () => {
    mutations['voiceInterviews:heartbeat']
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'));
    await startLiveCall();
    expect(mutations['voiceInterviews:heartbeat']).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(mutations['voiceInterviews:heartbeat']).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(mutations['voiceInterviews:heartbeat']).toHaveBeenCalledTimes(3);
    // Confirmed: back to the regular 20 s beat.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(mutations['voiceInterviews:heartbeat']).toHaveBeenCalledTimes(3);
  });

  it('sends the time cues and heartbeats while live', async () => {
    const { pc } = await startLiveCall();
    // The first heartbeat goes out as the call comes up: the server's record that it connected.
    expect(mutations['voiceInterviews:heartbeat']).toHaveBeenCalledTimes(1);
    const cueTexts = () =>
      pc.channel.sent
        .slice(2)
        .map((event) => (event.item as { content: { text: string }[] }).content[0].text as string);

    act(() => {
      vi.advanceTimersByTime(209_000);
    });
    expect(pc.channel.sent).toHaveLength(2);
    expect(mutations['voiceInterviews:heartbeat']).toHaveBeenCalledWith({ sessionId: 's1' });

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(cueTexts()).toHaveLength(1);
    expect(cueTexts()[0]).toContain('minute and a half');

    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(cueTexts()).toHaveLength(2);
    expect(cueTexts()[1]).toContain('planned time is over');
  });

  it('asks for the spoken goodbye when the interviewer ends in silence', async () => {
    const { pc } = await startLiveCall();

    act(() => {
      pc.channel.emit({
        type: 'response.done',
        response: { output: [{ type: 'function_call', name: 'end_interview', call_id: 'call_9' }] },
      });
    });
    const sentTypes = pc.channel.sent.slice(2).map((event) => event.type);
    expect(sentTypes).toEqual(['conversation.item.create', 'conversation.item.create', 'response.create']);
    expect(pc.channel.sent[2]).toMatchObject({ item: { type: 'function_call_output', call_id: 'call_9' } });
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();

    await act(async () => {
      pc.channel.emit({ type: 'output_audio_buffer.started' });
      pc.channel.emit({ type: 'output_audio_buffer.stopped' });
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith(expect.objectContaining({ reason: 'interviewer' }));
  });

  it('hangs up after the interviewer says goodbye and saves the transcript and usage', async () => {
    const { result, pc, onEnded } = await startLiveCall();

    act(() => {
      pc.channel.emit({
        type: 'conversation.item.added',
        previous_item_id: null,
        item: { id: 'a1', type: 'message', role: 'assistant' },
      });
      pc.channel.emit({ type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Háblame de ti.' });
      pc.channel.emit({
        type: 'conversation.item.added',
        previous_item_id: 'a1',
        item: { id: 'u1', type: 'message', role: 'user' },
      });
      pc.channel.emit({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'u1',
        transcript: 'Soy PM.',
      });
      pc.channel.emit({ type: 'output_audio_buffer.started' });
      pc.channel.emit({
        type: 'response.done',
        response: {
          output: [{ type: 'function_call', name: 'end_interview' }],
          usage: { input_token_details: { audio_tokens: 10 }, output_token_details: { audio_tokens: 30 } },
        },
      });
    });
    expect(result.current.captions.map((turn) => turn.text)).toEqual(['Háblame de ti.', 'Soy PM.']);
    // Still speaking her goodbye: no hang-up yet.
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();

    await act(async () => {
      pc.channel.emit({ type: 'output_audio_buffer.stopped' });
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({
      sessionId: 's1',
      reason: 'interviewer',
      transcript: [
        { speaker: 'interviewer', text: 'Háblame de ti.' },
        { speaker: 'candidate', text: 'Soy PM.' },
      ],
      textFallbackUsed: false,
      usage: { inputAudioTokens: 10, inputTextTokens: 0, cachedTokens: 0, outputAudioTokens: 30, outputTextTokens: 0 },
    });
    expect(onEnded).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 's1', reason: 'interviewer', saved: true }),
    );
    expect(result.current.status).toBe('ended');
    expect(pc.close).toHaveBeenCalled();
    expect(micTrack.stop).toHaveBeenCalled();
    expect(analytics.voiceInterviewEnded).toHaveBeenCalledWith(
      expect.objectContaining({ completed: true, engine: 'gpt-realtime-2.1', reason: 'interviewer' }),
    );
  });

  describe('the goodbye, once end_interview was called', () => {
    const endInterview = {
      type: 'response.done',
      response: { output: [{ type: 'function_call', name: 'end_interview' }] },
    };

    async function afterEnd(events: string[], ms: number) {
      const { pc } = await startLiveCall();
      await act(async () => {
        pc.channel.emit(endInterview);
        for (const type of events) pc.channel.emit({ type });
        await vi.advanceTimersByTimeAsync(ms);
      });
      return pc;
    }

    it('is not cut when its audio was generated but still plays', async () => {
      const pc = await afterEnd(['output_audio_buffer.started', 'response.output_audio.done'], 5_000);
      expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();

      await act(async () => {
        pc.channel.emit({ type: 'output_audio_buffer.stopped' });
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith(expect.objectContaining({ reason: 'interviewer' }));
    });

    it('is not cut when it starts to play after it was generated', async () => {
      const pc = await afterEnd(['response.output_audio.done'], 1_000);
      await act(async () => {
        pc.channel.emit({ type: 'output_audio_buffer.started' });
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();
    });

    it('ends the call when it never plays, and when the candidate talks over it', async () => {
      await afterEnd(['response.output_audio.done'], 1_600);
      expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);

      await afterEnd(['output_audio_buffer.started', 'output_audio_buffer.cleared'], 1_600);
      expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(2);
    });
  });

  it('sends typed answers and marks the text fallback', async () => {
    const { result, pc } = await startLiveCall();

    act(() => {
      expect(result.current.sendTyped('  Prefiero escribir  ')).toBe(true);
    });
    const [create, respond] = pc.channel.sent.slice(2);
    const item = create.item as { id: string; role: string; content: { text: string }[] };
    expect(item.role).toBe('user');
    expect(item.content[0].text).toBe('Prefiero escribir');
    expect(item.id.length).toBeLessThanOrEqual(32);
    expect(respond.type).toBe('response.create');
    expect(result.current.captions).toEqual([expect.objectContaining({ typed: true, text: 'Prefiero escribir' })]);
    expect(analytics.voiceInterviewTextFallbackUsed).toHaveBeenCalledTimes(1);

    await act(async () => {
      result.current.end('user');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'user',
        textFallbackUsed: true,
        transcript: [{ speaker: 'candidate', text: 'Prefiero escribir', typed: true }],
      }),
    );
  });

  it('mutes by disabling the microphone track', async () => {
    const { result } = await startLiveCall();
    act(() => {
      result.current.toggleMute();
    });
    expect(micTrack.enabled).toBe(false);
    expect(result.current.muted).toBe(true);
    act(() => {
      result.current.toggleMute();
    });
    expect(micTrack.enabled).toBe(true);
  });

  it('stops at a blocked microphone and can continue receive-only in text mode', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));

    await act(async () => {
      await result.current.start(config);
    });
    expect(result.current.status).toBe('mic-denied');
    expect(result.current.micIssue).toBe('denied');
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.start(config, { textOnly: true });
    });
    const pc = FakePeerConnection.last!;
    expect(pc.addTransceiver).toHaveBeenCalledWith('audio', { direction: 'recvonly' });
    expect(pc.addTrack).not.toHaveBeenCalled();
    expect(result.current.textOnly).toBe(true);
  });

  it('reports when the minutes have run out', async () => {
    fetchMock.mockResolvedValueOnce(sessionResponse(402, { error: 'NO_MINUTES' }));
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));
    await act(async () => {
      await result.current.start(config);
    });
    expect(result.current.status).toBe('failed');
    expect(result.current.error).toBe('NO_MINUTES');
    expect(analytics.voiceInterviewMinutesExhausted).toHaveBeenCalled();
    expect(micTrack.stop).toHaveBeenCalled();
  });

  it('treats a server hang-up while live as the end of the call', async () => {
    const { pc, onEnded } = await startLiveCall();
    act(() => {
      pc.connectionState = 'disconnected';
      pc.onconnectionstatechange?.();
    });
    await act(async () => {
      pc.channel.onclose?.();
      await vi.runOnlyPendingTimersAsync();
    });
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith(expect.objectContaining({ reason: 'error' }));
    expect(onEnded).toHaveBeenCalledWith(expect.objectContaining({ reason: 'error' }));
  });

  it('releases the reserved session once when the connection drops before the interviewer joins', async () => {
    const onEnded = vi.fn();
    const { result, unmount } = renderHook(() => useVoiceInterviewCall({ onEnded }));
    await act(async () => {
      await result.current.start(config);
    });
    const pc = FakePeerConnection.last!;
    expect(result.current.status).toBe('connecting');

    act(() => {
      pc.connectionState = 'failed';
      pc.onconnectionstatechange?.();
    });

    expect(result.current.status).toBe('failed');
    expect(result.current.error).toBe('CONNECTION_FAILED');
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({ sessionId: 's1', reason: 'error', transcript: [] });
    expect(onEnded).not.toHaveBeenCalled();

    // Leaving the failed screen does not end the released session again.
    unmount();
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);
  });

  it('releases a session still connecting when the screen is left', async () => {
    const { result, unmount } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));
    await act(async () => {
      await result.current.start(config);
    });
    expect(result.current.status).toBe('connecting');

    unmount();

    expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({ sessionId: 's1', reason: 'user', transcript: [] });
  });

  it('releases a session still connecting when the page is left, only once', async () => {
    const onEnded = vi.fn();
    const { result, unmount } = renderHook(() => useVoiceInterviewCall({ onEnded }));
    await act(async () => {
      await result.current.start(config);
    });
    const pc = FakePeerConnection.last!;

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({ sessionId: 's1', reason: 'user', transcript: [] });
    expect(micTrack.stop).toHaveBeenCalled();

    // A late session.created no longer opens the call, and unmounting does not release it twice.
    act(() => {
      pc.channel.emit({ type: 'session.created' });
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    unmount();
    expect(result.current.status).not.toBe('live');
    expect(mutations['voiceInterviews:heartbeat']).not.toHaveBeenCalled();
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('releases a session minted after the candidate cancelled', async () => {
    let answer!: (response: ReturnType<typeof sessionResponse>) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));
    let starting!: Promise<void>;
    await act(async () => {
      starting = result.current.start(config);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    });
    act(() => {
      result.current.cancel();
    });
    expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();

    await act(async () => {
      answer(sessionResponse());
      await starting;
    });

    expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({ sessionId: 's1', reason: 'user', transcript: [] });
    expect(result.current.status).toBe('idle');
  });

  it('keeps the next live call when a cancelled attempt gets a late answer without a session', async () => {
    let answerFirst!: (response: ReturnType<typeof sessionResponse>) => void;
    fetchMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerFirst = resolve;
        }),
      )
      .mockResolvedValueOnce(
        sessionResponse(201, { sessionId: 's2', sdp: 'answer-sdp', reservedSeconds: 420, plannedSeconds: 300 }),
      );
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));
    let first!: Promise<void>;
    await act(async () => {
      first = result.current.start(config);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });
    act(() => {
      result.current.cancel();
    });

    await act(async () => {
      await result.current.start(config);
    });
    act(() => {
      FakePeerConnection.last!.channel.emit({ type: 'session.created' });
    });
    expect(result.current.status).toBe('live');
    expect(result.current.sessionId).toBe('s2');

    await act(async () => {
      answerFirst(sessionResponse(201, { sdp: 'late-sdp', reservedSeconds: 420, plannedSeconds: 300 }));
      await first;
    });

    expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();
    expect(result.current.status).toBe('live');
  });

  it('drops a microphone granted after the call was cancelled', async () => {
    let grantMic!: (stream: typeof micStream) => void;
    getUserMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        grantMic = resolve;
      }),
    );
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));
    let starting!: Promise<void>;
    act(() => {
      starting = result.current.start(config);
    });
    act(() => {
      result.current.cancel();
    });

    await act(async () => {
      grantMic(micStream);
      await starting;
    });

    expect(micTrack.stop).toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakePeerConnection.last).toBeNull();
  });

  it('releases the session when the candidate cancels before the interviewer joins', async () => {
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));
    await act(async () => {
      await result.current.start(config);
    });

    act(() => {
      result.current.cancel();
    });

    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({ sessionId: 's1', reason: 'user', transcript: [] });
    expect(result.current.status).toBe('idle');
    expect(micTrack.stop).toHaveBeenCalled();
  });

  it('releases the session when the interviewer answer cannot be applied', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(FakePeerConnection.prototype, 'setRemoteDescription').mockRejectedValueOnce(new Error('bad answer'));
    const { result } = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn() }));

    await act(async () => {
      await result.current.start(config);
    });

    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({ sessionId: 's1', reason: 'error', transcript: [] });
    expect(result.current.status).toBe('failed');
    expect(result.current.error).toBe('CONNECTION_FAILED');
  });

  it('reports the call as not saved when the transcript cannot be stored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result, onEnded } = await startLiveCall();
    mutations['voiceInterviews:end'].mockRejectedValueOnce(new Error('offline'));

    await act(async () => {
      result.current.end('user');
      await vi.runOnlyPendingTimersAsync();
    });

    expect(onEnded).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1', reason: 'user', saved: false }));
    expect(result.current.status).toBe('ended');
  });

  it('hangs up at the end of the reservation and saves the transcript first', async () => {
    const { pc, onEnded } = await startLiveCall();
    act(() => {
      pc.channel.emit({
        type: 'conversation.item.added',
        previous_item_id: null,
        item: { id: 'a1', type: 'message', role: 'assistant' },
      });
      pc.channel.emit({ type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Pregunta.' });
      pc.channel.emit({
        type: 'conversation.item.added',
        previous_item_id: 'a1',
        item: { id: 'u1', type: 'message', role: 'user' },
      });
      pc.channel.emit({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'u1',
        transcript: 'Respuesta.',
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(419_000);
    });
    expect(mutations['voiceInterviews:end']).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith({
      sessionId: 's1',
      reason: 'error',
      transcript: [
        { speaker: 'interviewer', text: 'Pregunta.' },
        { speaker: 'candidate', text: 'Respuesta.' },
      ],
      textFallbackUsed: false,
    });
    expect(onEnded).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1', reason: 'limit', saved: true }));
  });

  it('ends the call when the page is left', async () => {
    const { unmount } = await startLiveCall();
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      await vi.runOnlyPendingTimersAsync();
    });
    unmount();
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledTimes(1);
    expect(mutations['voiceInterviews:end']).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 's1', reason: 'user', textFallbackUsed: false }),
    );
  });

  it('tracks whether Marina is listening, thinking or speaking', async () => {
    const { result, pc } = await startLiveCall();
    expect(result.current.interviewerState).toBe('listening');
    act(() => {
      pc.channel.emit({ type: 'input_audio_buffer.committed' });
    });
    expect(result.current.interviewerState).toBe('thinking');
    act(() => {
      pc.channel.emit({ type: 'output_audio_buffer.started' });
    });
    expect(result.current.interviewerState).toBe('speaking');
    act(() => {
      pc.channel.emit({ type: 'output_audio_buffer.stopped' });
    });
    expect(result.current.interviewerState).toBe('listening');
  });

  it('reports each finished answer with its question for the live coach', async () => {
    const onCandidateTurn = vi.fn();
    const hook = renderHook(() => useVoiceInterviewCall({ onEnded: vi.fn(), onCandidateTurn }));
    await act(async () => {
      await hook.result.current.start({ ...config, liveFeedback: true });
    });
    const pc = FakePeerConnection.last!;
    act(() => {
      pc.channel.emit({ type: 'session.created' });
      pc.channel.emit({
        type: 'conversation.item.added',
        previous_item_id: null,
        item: { id: 'a1', type: 'message', role: 'assistant' },
      });
      pc.channel.emit({ type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: '¿Un reto?' });
      pc.channel.emit({
        type: 'conversation.item.added',
        previous_item_id: 'a1',
        item: { id: 'u1', type: 'message', role: 'user' },
      });
      pc.channel.emit({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'u1',
        transcript: 'Migré pagos.',
      });
    });
    expect(onCandidateTurn).toHaveBeenCalledWith({
      sessionId: 's1',
      question: '¿Un reto?',
      answer: 'Migré pagos.',
      turnIndex: 1,
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).liveFeedback).toBe(true);

    act(() => {
      hook.result.current.sendTyped('Y lideré el equipo');
    });
    expect(onCandidateTurn).toHaveBeenLastCalledWith(
      expect.objectContaining({ question: '¿Un reto?', answer: 'Y lideré el equipo', turnIndex: 2 }),
    );
    expect(hook.result.current.interviewerState).toBe('thinking');
  });
});
