'use client';

import { useEffect, useRef, useState } from 'react';
import type { LevelReader } from '@/lib/audio/level-meter';
import { cn } from '@/lib/utils';

/** Above this smoothed level a side counts as speaking. */
const SPEAKING_THRESHOLD = 0.08;
/** Speech has gaps between words; stay "speaking" through them. */
const SPEAKING_HOLD_MS = 450;

/**
 * Runs `onFrame` with a smoothed level on every animation frame, straight to
 * the DOM so a talking interviewer does not re-render React 60 times a second.
 * Reports speaking/quiet transitions, which are rare, through state.
 */
export function useLevelFrames(read: LevelReader, active: boolean, onFrame: (level: number) => void): boolean {
  const [speaking, setSpeaking] = useState(false);
  const onFrameRef = useRef(onFrame);
  const readRef = useRef(read);
  useEffect(() => {
    onFrameRef.current = onFrame;
    readRef.current = read;
  });

  useEffect(() => {
    if (!active) {
      onFrameRef.current(0);
      return;
    }
    let frame = 0;
    let smoothed = 0;
    let lastLoudAt = 0;
    let isSpeaking = false;
    const loop = (now: number) => {
      const level = readRef.current();
      // Fast attack, slow release: syllables pop, silences settle.
      smoothed = level > smoothed ? smoothed + (level - smoothed) * 0.5 : smoothed + (level - smoothed) * 0.12;
      onFrameRef.current(smoothed);
      if (smoothed > SPEAKING_THRESHOLD) lastLoudAt = now;
      const next = now - lastLoudAt < SPEAKING_HOLD_MS;
      if (next !== isSpeaking) {
        isSpeaking = next;
        setSpeaking(next);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      onFrameRef.current(0);
      setSpeaking(false);
    };
  }, [active]);

  return active && speaking;
}

const METER_BARS = [0.35, 0.6, 1, 0.6, 0.35];

interface MicMeterProps {
  read: LevelReader;
  active: boolean;
  className?: string;
}

/** Five-bar meter of the candidate's microphone: proof that we hear you. */
export function MicMeter({ read, active, className }: MicMeterProps) {
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);

  useLevelFrames(read, active, (level) => {
    barsRef.current.forEach((bar, index) => {
      if (!bar) return;
      const weight = METER_BARS[index] ?? 1;
      bar.style.transform = `scaleY(${Math.max(0.18, Math.min(1, level * 1.6 * weight + 0.12))})`;
    });
  });

  return (
    <span className={cn('flex h-4 items-center gap-0.5', className)} aria-hidden="true">
      {METER_BARS.map((weight, index) => (
        <span
          key={`${weight}-${index}`}
          ref={(node) => {
            barsRef.current[index] = node;
          }}
          className="h-full w-1 origin-center scale-y-[0.18] rounded-full bg-current"
        />
      ))}
    </span>
  );
}

const SEGMENTS = 14;

interface MicLevelBarProps {
  read: LevelReader;
  active: boolean;
  /** Muted: the bar stays dark whatever the microphone hears. */
  muted?: boolean;
  className?: string;
}

/** A clear horizontal level meter for the candidate's microphone. */
export function MicLevelBar({ read, active, muted = false, className }: MicLevelBarProps) {
  const segmentsRef = useRef<(HTMLSpanElement | null)[]>([]);

  useLevelFrames(read, active && !muted, (level) => {
    const lit = Math.round(Math.min(1, level * 1.8) * SEGMENTS);
    segmentsRef.current.forEach((segment, index) => {
      if (segment) segment.dataset.lit = index < lit ? 'true' : 'false';
    });
  });

  return (
    <span className={cn('flex h-3 items-end gap-0.5', className)} aria-hidden="true">
      {Array.from({ length: SEGMENTS }, (_, index) => (
        <span
          key={index}
          ref={(node) => {
            segmentsRef.current[index] = node;
          }}
          data-lit="false"
          style={{ height: `${40 + (index / (SEGMENTS - 1)) * 60}%` }}
          className="w-1 rounded-full bg-border transition-colors duration-75 data-[lit=true]:bg-accent motion-reduce:transition-none"
        />
      ))}
    </span>
  );
}
