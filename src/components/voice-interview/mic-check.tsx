'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createAudioContext, liveLevelReader, type LevelReader } from '@/lib/audio/level-meter';
import { MicMeter } from './audio-level';

type MicCheckState = 'idle' | 'testing' | 'failed';

/**
 * Optional microphone test before the call: opens the mic, shows a live
 * level, and closes it again. Nothing is recorded or sent.
 */
export function MicCheck() {
  const t = useTranslations('tools.mockInterview.setup');
  const [state, setState] = useState<MicCheckState>('idle');
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const readerRef = useRef<LevelReader | null>(null);
  // Bumped by every start, stop and unmount: a getUserMedia() that resolves
  // for an older attempt is stale and its stream is closed, not used.
  const attemptRef = useRef(0);
  const startingRef = useRef(false);

  const stop = useCallback(() => {
    attemptRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    readerRef.current = null;
    const ctx = ctxRef.current;
    ctxRef.current = null;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  }, []);

  useEffect(() => stop, [stop]);

  const start = async () => {
    if (startingRef.current) return;
    stop();
    const attempt = attemptRef.current;
    startingRef.current = true;
    try {
      const ctx = createAudioContext();
      if (!ctx) throw new Error('Web Audio unavailable');
      ctxRef.current = ctx;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (attempt !== attemptRef.current) {
        // Stopped or unmounted while the permission prompt was open.
        stream.getTracks().forEach((track) => track.stop());
        if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
        return;
      }
      streamRef.current = stream;
      readerRef.current = liveLevelReader(ctx, stream);
      if (!readerRef.current) throw new Error('Microphone level unreadable');
      setState('testing');
    } catch {
      if (attempt !== attemptRef.current) return;
      stop();
      setState('failed');
    } finally {
      startingRef.current = false;
    }
  };

  const read = () => readerRef.current?.() ?? 0;

  if (state === 'testing') {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-2 text-xs text-foreground">
          <span className="sr-only">{t('micTestLevel')}</span>
          <MicMeter read={read} active className="text-accent-link" />
          {t('micTesting')}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="gap-1.5 min-h-11"
          onClick={() => {
            stop();
            setState('idle');
          }}
        >
          <Square className="size-3.5" />
          {t('micTestStop')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" className="gap-1.5 min-h-11" onClick={() => void start()}>
        <Mic className="size-4" />
        {t('micTest')}
      </Button>
      {state === 'failed' && (
        <p role="alert" className="text-xs text-muted-foreground">
          {t('micTestFailed')}
        </p>
      )}
    </div>
  );
}
