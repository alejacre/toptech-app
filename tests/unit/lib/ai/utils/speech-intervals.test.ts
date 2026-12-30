// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { analyzeFluency } from '@/lib/ai/utils/fluency';
import { speechIntervals, type LevelSample } from '@/lib/ai/utils/speech-intervals';

const FRAME = 0.05;

/** Build level samples from [seconds, level] runs, one sample every 50 ms. */
function track(...runs: Array<[seconds: number, level: number]>): LevelSample[] {
  const samples: LevelSample[] = [];
  let t = 0;
  for (const [seconds, level] of runs) {
    const frames = Math.round(seconds / FRAME);
    for (let index = 0; index < frames; index++) {
      samples.push({ t: Math.round(t * 1000) / 1000, level });
      t += FRAME;
    }
  }
  return samples;
}

const SILENCE = 0.002;
const SPEECH = 0.12;

describe('speechIntervals', () => {
  it('finds nothing in silence, or with too few samples', () => {
    expect(speechIntervals(track([5, SILENCE]))).toEqual([]);
    expect(speechIntervals([{ t: 0, level: SPEECH }])).toEqual([]);
  });

  it('returns one interval for one utterance between silences', () => {
    expect(speechIntervals(track([1, SILENCE], [3, SPEECH], [1, SILENCE]))).toEqual([{ start: 1, end: 4 }]);
  });

  it('merges the short gaps between words and keeps a real pause', () => {
    const intervals = speechIntervals(
      track([0.5, SILENCE], [1, SPEECH], [0.2, SILENCE], [1, SPEECH], [2, SILENCE], [1.5, SPEECH], [0.5, SILENCE]),
    );
    expect(intervals).toEqual([
      { start: 0.5, end: 2.7 },
      { start: 4.7, end: 6.2 },
    ]);
  });

  it('drops clicks shorter than 200 ms', () => {
    expect(speechIntervals(track([1, SILENCE], [0.1, SPEECH], [1, SILENCE], [2, SPEECH], [1, SILENCE]))).toEqual([
      { start: 2.1, end: 4.1 },
    ]);
  });

  it('raises the threshold with the noise floor, so a steady hum is not speech', () => {
    const hum = 0.02;
    expect(speechIntervals(track([2, hum], [2, SPEECH], [2, hum]))).toEqual([{ start: 2, end: 4 }]);
  });

  it('still finds speech when the answer is nearly all speech, or all of it', () => {
    expect(speechIntervals(track([0.2, SILENCE], [6, SPEECH], [0.1, SILENCE]))).toEqual([{ start: 0.2, end: 6.2 }]);
    expect(speechIntervals(track([5, SPEECH]))).toEqual([{ start: 0, end: 5 }]);
  });

  it('tolerates uneven sampling, as a throttled timer produces', () => {
    const samples = [
      { t: 0, level: SILENCE },
      { t: 0.4, level: SPEECH },
      { t: 1.7, level: SPEECH },
      { t: 2.1, level: SILENCE },
      { t: 4.3, level: SPEECH },
      { t: 4.9, level: SILENCE },
    ];
    expect(speechIntervals(samples)).toEqual([
      { start: 0.4, end: 2.1 },
      { start: 4.3, end: 4.9 },
    ]);
  });

  it('gives analyzeFluency the duration and the long pause, as Whisper segments did', () => {
    const intervals = speechIntervals(track([0.5, SILENCE], [4, SPEECH], [2, SILENCE], [4, SPEECH], [0.5, SILENCE]));
    const words = Array.from({ length: 20 }, () => 'palabra').join(' ');

    const metrics = analyzeFluency(
      words,
      intervals.map((interval) => ({ ...interval, text: '' })),
      'es',
    );

    expect(metrics.durationSeconds).toBe(10);
    expect(metrics.longPauses).toBe(1);
    expect(metrics.wordsPerMinute).toBe(120);
  });
});
