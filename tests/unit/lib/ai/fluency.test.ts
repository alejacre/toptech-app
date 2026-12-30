// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { analyzeFluency, type TranscriptSegment } from '@/lib/ai/utils/fluency';

/** Build evenly-spaced segments with explicit gaps for pause testing. */
function seg(start: number, end: number, text: string): TranscriptSegment {
  return { start, end, text };
}

describe('analyzeFluency', () => {
  describe('filler detection', () => {
    it('counts Spanish fillers', () => {
      const transcript = 'Eh, bueno, pues, yo creo que o sea está bien, vale…';
      const segments = [seg(0, 4, transcript)];
      const r = analyzeFluency(transcript, segments, 'es');
      // fillers: eh, bueno, pues, "o sea", vale = 5
      expect(r.fillerCount).toBe(5);
    });

    it('counts English fillers including multi-word', () => {
      const transcript = 'Um, I think, you know, like, it was basically, fine';
      const segments = [seg(0, 4, transcript)];
      const r = analyzeFluency(transcript, segments, 'en');
      // fillers: um, "you know", like, basically = 4
      expect(r.fillerCount).toBe(4);
    });

    it('falls back to Spanish dictionary for unknown locale', () => {
      const transcript = 'eh, pues, vale…';
      const r = analyzeFluency(transcript, [seg(0, 2, transcript)], 'pt');
      expect(r.fillerCount).toBe(3);
    });

    it('does not count ordinary words used as speech', () => {
      const es = 'Este proyecto salió bueno para el equipo, pues lo lanzamos y vale la pena por tipo de cliente';
      const en = 'I like SQL so that reports actually load, and I basically own the pipeline';
      expect(analyzeFluency(es, [seg(0, 4, es)], 'es').fillerCount).toBe(0);
      expect(analyzeFluency(en, [seg(0, 4, en)], 'en').fillerCount).toBe(0);
    });

    it('counts ordinary words in a filler position', () => {
      const transcript = 'So, I led the team and it was, like, huge… so.';
      expect(analyzeFluency(transcript, [seg(0, 4, transcript)], 'en').fillerCount).toBe(3);
    });

    it('computes filler rate per 100 words', () => {
      // 4 fillers in 10 words → 40 per 100
      const transcript = 'um uh er like, one two three four five six';
      const r = analyzeFluency(transcript, [seg(0, 5, transcript)], 'en');
      expect(r.fillerCount).toBe(4);
      expect(r.fillerRate).toBe(40);
    });
  });

  describe('words per minute', () => {
    it('computes WPM from segment duration', () => {
      // 12 words over 6 seconds → 120 wpm
      const transcript = 'one two three four five six seven eight nine ten eleven twelve';
      const segments = [seg(0, 6, transcript)];
      const r = analyzeFluency(transcript, segments, 'en');
      expect(r.wordsPerMinute).toBe(120);
      expect(r.durationSeconds).toBe(6);
    });

    it('returns 0 WPM when there is no duration', () => {
      const r = analyzeFluency('hello world', [], 'en');
      expect(r.wordsPerMinute).toBe(0);
      expect(r.durationSeconds).toBe(0);
    });
  });

  describe('long pauses', () => {
    it('detects pauses longer than 1.5s between segments', () => {
      const segments = [
        seg(0, 2, 'first part'),
        seg(4, 6, 'second part'), // gap 2.0s → long pause
        seg(6.5, 8, 'third part'), // gap 0.5s → not a pause
        seg(11, 13, 'fourth part'), // gap 3.0s → long pause
      ];
      const transcript = 'first part second part third part fourth part';
      const r = analyzeFluency(transcript, segments, 'en');
      expect(r.longPauses).toBe(2);
    });

    it('counts no pauses for a single segment', () => {
      const r = analyzeFluency('continuous speech here', [seg(0, 3, 'continuous speech here')], 'en');
      expect(r.longPauses).toBe(0);
    });
  });

  describe('fluency score', () => {
    it('is 100 for clean, well-paced speech with no fillers or pauses', () => {
      // 14 words / 6s = 140 wpm (in band), no fillers, no pauses
      const transcript = 'one two three four five six seven eight nine ten alpha beta gamma delta';
      const r = analyzeFluency(transcript, [seg(0, 6, transcript)], 'en');
      expect(r.fillerCount).toBe(0);
      expect(r.wordsPerMinute).toBe(140);
      expect(r.fluencyScore).toBe(100);
    });

    it('penalizes heavy filler usage', () => {
      const clean = 'one two three four five six seven eight nine ten alpha beta gamma delta';
      const filled = 'um uh like you know ' + clean;
      const cleanScore = analyzeFluency(clean, [seg(0, 6, clean)], 'en').fluencyScore;
      const filledScore = analyzeFluency(filled, [seg(0, 6, filled)], 'en').fluencyScore;
      expect(filledScore).toBeLessThan(cleanScore);
    });

    it('returns 0 when there is no measurable speech', () => {
      const r = analyzeFluency('', [], 'es');
      expect(r.fluencyScore).toBe(0);
    });

    it('penalizes pace far outside the natural band', () => {
      // 30 words / 6s = 300 wpm (way too fast)
      const fast = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
      const r = analyzeFluency(fast, [seg(0, 6, fast)], 'en');
      expect(r.wordsPerMinute).toBe(300);
      expect(r.fluencyScore).toBeLessThan(100);
    });

    it('clamps score to the 0–100 range', () => {
      const messy = 'um uh er like you know ' + Array.from({ length: 60 }, () => 'um').join(' ');
      const segments = [seg(0, 1, 'a'), seg(5, 6, 'b'), seg(20, 21, 'c'), seg(40, 41, 'd')];
      const r = analyzeFluency(messy, segments, 'en');
      expect(r.fluencyScore).toBeGreaterThanOrEqual(0);
      expect(r.fluencyScore).toBeLessThanOrEqual(100);
    });
  });
});
