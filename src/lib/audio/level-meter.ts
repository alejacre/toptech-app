import type { LevelSample } from '@/lib/ai/utils/speech-intervals';

/** How often the meter reads the microphone level. */
export const LEVEL_SAMPLE_MS = 50;

export interface LevelMeter {
  /** Stop sampling, release the audio graph and return every sample taken. Idempotent. */
  stop(): LevelSample[];
}

type AudioContextConstructor = new () => AudioContext;

/** A Web Audio context (Safari's prefixed one too); null where Web Audio is missing or refuses to start. */
export function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Context: AudioContextConstructor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  if (!Context) return null;
  try {
    return new Context();
  } catch {
    return null;
  }
}

/** Root mean square of the analyser's current frame: 0 is silence, speech is roughly 0.02-0.2. */
function rmsOf(analyser: AnalyserNode, frame: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(frame);
  let sum = 0;
  for (const value of frame) sum += value * value;
  return Math.sqrt(sum / frame.length);
}

/** Reads the loudness of a stream now, 0-1, for a level indicator. */
export type LevelReader = () => number;

/**
 * A live loudness reader on `stream` inside `context`, scaled so speech fills
 * an indicator. Null when the context cannot read the stream (Firefox throws
 * when the sample rates differ); the indicator then stays at 0. It never
 * touches the stream's tracks; closing the context releases it.
 */
export function liveLevelReader(context: AudioContext, stream: MediaStream): LevelReader | null {
  let analyser: AnalyserNode;
  try {
    const source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
  } catch {
    return null;
  }
  const frame = new Float32Array(analyser.fftSize);
  return () => Math.min(1, rmsOf(analyser, frame) * 5);
}

/**
 * Sample the loudness of a live microphone stream while it records, for
 * `speechIntervals`. Browser-only and best effort: returns null where Web Audio
 * is missing or fails, and the caller then skips the fluency metrics. It never
 * touches the stream's tracks, which the recorder owns.
 */
export function startLevelMeter(stream: MediaStream): LevelMeter | null {
  const context = createAudioContext();
  if (!context) return null;

  let source: MediaStreamAudioSourceNode;
  let analyser: AnalyserNode;
  try {
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    // Created after an await, a context can start suspended and read silence.
    if (context.state === 'suspended') void context.resume().catch(() => {});
  } catch {
    // Firefox throws here when the microphone and context sample rates differ:
    // release the context, browsers cap how many can be open.
    void context.close().catch(() => {});
    return null;
  }

  const frame = new Float32Array(analyser.fftSize);
  const samples: LevelSample[] = [];
  const startedAt = performance.now();
  const timer = setInterval(() => {
    samples.push({ t: (performance.now() - startedAt) / 1000, level: rmsOf(analyser, frame) });
  }, LEVEL_SAMPLE_MS);

  let stopped = false;
  return {
    stop() {
      if (!stopped) {
        stopped = true;
        clearInterval(timer);
        try {
          source.disconnect();
        } catch {
          /* already disconnected */
        }
        void context.close().catch(() => {});
      }
      return samples;
    },
  };
}
