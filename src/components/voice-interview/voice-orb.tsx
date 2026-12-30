'use client';

import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import type { InterviewerState } from '@/hooks/use-voice-interview-call';
import type { LevelReader } from '@/lib/audio/level-meter';
import { useLevelFrames } from './audio-level';

const POINTS = 120;
const RINGS = 3;

interface VoiceOrbProps {
  read: LevelReader;
  active: boolean;
  state: InterviewerState;
  /** Rendered in the middle: the company logo or the interviewer's initial. */
  children: React.ReactNode;
  className?: string;
}

/**
 * The interviewer's voice, drawn as three hairline rings that ripple with the
 * real level of her audio. Listening, they rest almost still; thinking, a
 * slow arc travels around them; speaking, they open out with each syllable.
 * Colour comes from the accent token through `currentColor`, so light and
 * dark themes follow the design system. With reduced motion the rings keep
 * their shape and only their strength follows the voice.
 */
export function VoiceOrb({ read, active, state, children, className }: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  // Keep the backing store in step with the CSS size and pixel density.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const frameRef = useRef({ t: 0, color: '', colorAge: 0 });

  useLevelFrames(read, active, (level) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const frame = frameRef.current;
    // Re-read the token now and then, so a theme switch mid-call is picked up.
    if (frame.colorAge-- <= 0 || !frame.color) {
      frame.color = getComputedStyle(canvas).color;
      frame.colorAge = 30;
    }
    const thinking = stateRef.current === 'thinking';
    frame.t += reduceMotion ? 0 : thinking ? 0.012 : 0.02 + level * 0.05;

    const { width, height } = canvas;
    const size = Math.min(width, height);
    const cx = width / 2;
    const cy = height / 2;
    const base = size * 0.31;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = frame.color;
    ctx.lineWidth = Math.max(1.5, size * 0.008);
    ctx.lineJoin = 'round';

    for (let ring = 0; ring < RINGS; ring++) {
      const amplitude = reduceMotion ? 0 : size * (0.004 + level * 0.07) * (1 - ring * 0.22);
      const radius = base + ring * size * 0.05 + (reduceMotion ? 0 : level * size * 0.02 * ring);
      ctx.globalAlpha = (0.85 - ring * 0.25) * (0.6 + Math.min(1, level * 1.4) * 0.4);
      ctx.beginPath();
      for (let i = 0; i <= POINTS; i++) {
        const angle = (i / POINTS) * Math.PI * 2;
        const wave =
          Math.sin(angle * 3 + frame.t * (1.3 + ring * 0.4)) * 0.5 +
          Math.sin(angle * 5 - frame.t * (0.9 + ring * 0.3)) * 0.3 +
          Math.sin(angle * 8 + frame.t * 2.1) * 0.2;
        const r = radius + wave * amplitude;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Thinking: a quiet arc travelling around the outer ring.
    if (thinking) {
      const start = reduceMotion ? -Math.PI / 2 : frame.t * 4;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(2, size * 0.012);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, base + (RINGS - 1) * size * 0.05, start, start + Math.PI * 0.45);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

  return (
    <div className={cn('relative grid aspect-square place-items-center text-accent-link', className)}>
      <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden="true" />
      <div className="relative grid size-[44%] place-items-center rounded-full border border-border bg-card text-foreground shadow-sm">
        {children}
      </div>
    </div>
  );
}
