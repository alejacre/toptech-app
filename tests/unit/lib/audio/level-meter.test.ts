import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAudioContext, LEVEL_SAMPLE_MS, liveLevelReader, startLevelMeter } from '@/lib/audio/level-meter';

class FakeAnalyser {
  fftSize = 0;
  getFloatTimeDomainData(frame: Float32Array) {
    frame.fill(0.1);
  }
}

class FakeSource {
  disconnected = false;
  connect() {}
  disconnect() {
    this.disconnected = true;
  }
}

class FakeAudioContext {
  static last: FakeAudioContext | undefined;
  state = 'running';
  closed = false;
  source = new FakeSource();
  constructor() {
    FakeAudioContext.last = this;
  }
  createMediaStreamSource() {
    return this.source;
  }
  createAnalyser() {
    return new FakeAnalyser();
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

const stream = {} as MediaStream;

describe('startLevelMeter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns null without Web Audio, so the caller skips the fluency metrics', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(startLevelMeter(stream)).toBeNull();
  });

  it('samples the RMS level until stopped, then releases the audio graph', () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const meter = startLevelMeter(stream);
    expect(meter).not.toBeNull();

    vi.advanceTimersByTime(LEVEL_SAMPLE_MS * 4);
    const samples = meter!.stop();
    vi.advanceTimersByTime(LEVEL_SAMPLE_MS * 4);

    expect(samples).toHaveLength(4);
    expect(samples[0].level).toBeCloseTo(0.1, 6);
    expect(samples.every((sample, index) => index === 0 || sample.t >= samples[index - 1].t)).toBe(true);
    expect(FakeAudioContext.last?.closed).toBe(true);
    expect(FakeAudioContext.last?.source.disconnected).toBe(true);
    // Idempotent: a second stop returns the same samples and takes no new ones.
    expect(meter!.stop()).toHaveLength(4);
  });
});

describe('liveLevelReader', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the current loudness scaled to 0-1 for an indicator', () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const context = createAudioContext()!;
    const read = liveLevelReader(context, stream);
    expect(read?.()).toBeCloseTo(0.5, 6);
  });

  it('caps loud input at 1', () => {
    class LoudAnalyser extends FakeAnalyser {
      getFloatTimeDomainData(frame: Float32Array) {
        frame.fill(0.9);
      }
    }
    const context = { createMediaStreamSource: () => new FakeSource(), createAnalyser: () => new LoudAnalyser() };
    expect(liveLevelReader(context as unknown as AudioContext, stream)?.()).toBe(1);
  });

  it('returns null when the context cannot read the stream', () => {
    const context = {
      createMediaStreamSource: () => {
        throw new DOMException('sample rate mismatch', 'NotSupportedError');
      },
    };
    expect(liveLevelReader(context as unknown as AudioContext, stream)).toBeNull();
  });

  it('has no context without Web Audio', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(createAudioContext()).toBeNull();
  });
});
