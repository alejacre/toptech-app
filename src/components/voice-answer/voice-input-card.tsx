'use client';

import { m, AnimatePresence } from 'framer-motion';
import { fadeInOut } from '@/lib/constants/animations';
import { Mic, MicOff, Square, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { Mode } from './use-interview-input-reducer';

interface VoiceInputCardProps {
  mode: Mode;
  transcript: string;
  recordingTime: number;
  barRandoms: Array<{ id: number; height: number; duration: number }>;
  isSubmitting: boolean;
  submitLabel: string;
  minChars: number;
  /** The browser can record: without it only the typed answer is offered. */
  recordingSupported: boolean;
  /** A live caption runs: submit waits until it holds `minChars`. Without one the transcription decides. */
  requireCaption: boolean;
  onStartRecording: () => void;
  onCancelRecording: () => void;
  onVoiceSubmit: () => void;
}

function formatTime(seconds: number): string {
  const mins = String(Math.floor(seconds / 60)).padStart(2, '0');
  const secs = String(seconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function VoiceInputCard({
  mode,
  transcript,
  recordingTime,
  barRandoms,
  isSubmitting,
  submitLabel,
  minChars,
  recordingSupported,
  requireCaption,
  onStartRecording,
  onCancelRecording,
  onVoiceSubmit,
}: VoiceInputCardProps) {
  const t = useTranslations('tools.mockInterview.input');

  if (!recordingSupported) {
    return (
      <div className="bg-card border border-border rounded-lg p-6">
        <div className="flex flex-col items-center gap-4">
          <MicOff className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground text-center">{t('errors.voiceNotSupported')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-card border border-border rounded-lg p-6">
      <AnimatePresence mode="wait">
        {mode === 'idle' || mode === 'speaking' ? (
          <m.div key="idle" {...fadeInOut} className="flex flex-col items-center gap-4">
            <Button
              onClick={onStartRecording}
              disabled={isSubmitting || mode === 'speaking'}
              size="record"
              aria-label={t('tapToRecord')}
            >
              <Mic aria-hidden="true" />
            </Button>
            <p className="text-sm text-muted-foreground">{t('tapToRecord')}</p>
          </m.div>
        ) : mode === 'transcribing' ? (
          <m.div key="transcribing" {...fadeInOut} className="flex flex-col items-center gap-4 py-4">
            <Loader2 className="size-8 text-accent-link animate-spin" />
            <p className="text-sm text-muted-foreground">{t('transcribing')}</p>
            {transcript && (
              <div className="w-full p-4 rounded-lg bg-secondary/50 max-h-32 overflow-y-auto scrollbar-hide">
                <p className="text-sm text-muted-foreground">{transcript}</p>
              </div>
            )}
          </m.div>
        ) : (
          <m.div key="recording" {...fadeInOut} className="space-y-4">
            <div className="flex items-center justify-center gap-4">
              <span className="size-3 rounded-full bg-destructive" aria-hidden="true" />
              <span className="text-lg tabular-nums text-foreground">{formatTime(recordingTime)}</span>
            </div>

            <div className="flex items-center justify-center gap-1 h-12">
              {barRandoms.map(({ id, height, duration }) => {
                const animateHeight = mode === 'recording' ? [8, height, 8] : 8;
                const transitionDelay = id * 0.05;

                return (
                  <m.div
                    key={id}
                    animate={{ height: animateHeight }}
                    transition={{ repeat: Infinity, duration, delay: transitionDelay }}
                    className="w-1 rounded-full bg-accent"
                    style={{ height: 8 }}
                  />
                );
              })}
            </div>

            {transcript && (
              <div className="p-4 rounded-lg bg-secondary/50 max-h-32 overflow-y-auto scrollbar-hide">
                <p className="text-sm text-muted-foreground">{transcript}</p>
              </div>
            )}

            <div className="flex justify-center gap-3">
              <Button onClick={onCancelRecording} variant="outline" size="lg" className="gap-2">
                <Square className="size-4" />
                {t('cancel')}
              </Button>
              <Button
                onClick={onVoiceSubmit}
                size="lg"
                disabled={(requireCaption && transcript.trim().length < minChars) || isSubmitting}
                className="gap-2"
              >
                <MicOff className="size-4" />
                {submitLabel}
              </Button>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
