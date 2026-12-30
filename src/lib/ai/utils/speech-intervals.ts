/**
 * Speech intervals from the loudness the browser measured while recording.
 *
 * The fluency metrics (#2) need when each stretch of speech starts and ends:
 * speech duration and pauses longer than 1.5 s. Hosted Whisper used to return
 * those as segment timestamps, but `whisper-1` shuts down on 2027-02-26 and its
 * replacement, `gpt-transcribe`, returns text only. The recorder samples the
 * microphone level instead (`src/lib/audio/level-meter.ts`), and this function
 * turns those samples into intervals. Pure and deterministic.
 */

/** One loudness reading: `t` in seconds since recording started, `level` the RMS of the frame (0-1). */
export interface LevelSample {
  t: number;
  level: number;
}

export interface SpeechInterval {
  start: number;
  end: number;
}

export interface SpeechIntervalOptions {
  /** The noise floor is this percentile of all levels: most answers contain some silence. */
  floorPercentile: number;
  /** ...capped here, so an answer that is nearly all speech does not set the floor at speech level. */
  maxFloor: number;
  /** A frame is speech when its level is at least this multiple of the noise floor... */
  thresholdRatio: number;
  /** ...and at least this absolute level, so a silent room's floor of ~0 does not make every hiss speech. */
  minThreshold: number;
  /** Silences shorter than this (seconds) are gaps between words, not pauses: merged. */
  mergeGapSeconds: number;
  /** Bursts shorter than this (seconds) after merging are clicks or bumps, not speech: dropped. */
  minSpeechSeconds: number;
}

const SPEECH_INTERVAL_DEFAULTS: SpeechIntervalOptions = {
  floorPercentile: 0.1,
  maxFloor: 0.015,
  thresholdRatio: 3,
  minThreshold: 0.01,
  mergeGapSeconds: 0.3,
  minSpeechSeconds: 0.2,
};

/**
 * Turn level samples into speech intervals, in order.
 *
 * Each sample covers the time until the next one, so jittery sampling (a timer
 * is never exact) shifts edges by a frame at most. Returns `[]` when nothing
 * crosses the threshold, and the caller then skips the fluency metrics.
 */
export function speechIntervals(
  samples: readonly LevelSample[],
  options: SpeechIntervalOptions = SPEECH_INTERVAL_DEFAULTS,
): SpeechInterval[] {
  if (samples.length < 2) return [];

  const levels = samples.map((sample) => sample.level).sort((a, b) => a - b);
  const floor = Math.min(options.maxFloor, levels[Math.floor(options.floorPercentile * (levels.length - 1))]);
  const threshold = Math.max(options.minThreshold, floor * options.thresholdRatio);
  const lastFrame = samples[samples.length - 1].t - samples[samples.length - 2].t;

  const raw: SpeechInterval[] = [];
  let current: SpeechInterval | null = null;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    const frameEnd = index + 1 < samples.length ? samples[index + 1].t : sample.t + lastFrame;
    if (sample.level >= threshold) {
      if (current) current.end = frameEnd;
      else current = { start: sample.t, end: frameEnd };
    } else if (current) {
      raw.push(current);
      current = null;
    }
  }
  if (current) raw.push(current);

  const merged: SpeechInterval[] = [];
  for (const interval of raw) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start - previous.end < options.mergeGapSeconds) previous.end = interval.end;
    else merged.push({ ...interval });
  }

  return merged
    .filter((interval) => interval.end - interval.start >= options.minSpeechSeconds)
    .map((interval) => ({ start: round(interval.start), end: round(interval.end) }));
}

function round(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}
