'use client';

import { useState, useEffect } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { staggerItem, staggerItemSubtle } from '@/lib/constants/animations';
import { useTranslations } from 'next-intl';
import { FEATURE_COLORS, ANIMATION, type FeatureKey } from '@/lib/constants/design-tokens';
import type { AiJobStatus } from '@/hooks/use-ai-job';
import { cn } from '@/lib/utils';

interface LoadingProps {
  variant: FeatureKey;
  /**
   * Real persisted job state (ADR 0002: no simulated progress). `null` or
   * `undefined` means the job has not been created yet, which reads as pending.
   */
  status?: AiJobStatus | null;
  /** Server `createdAt` of the job; drives the elapsed timer when present. */
  startedAt?: number;
}

/** Features with a `tools.loading.expected.<feature>` duration hint. */
const EXPECTED_HINT_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  'cv',
  'salary',
  'linkedin',
  'interview',
  'coverLetter',
  'resume',
  'selfMap',
]);

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export default function Loading({ variant, status, startedAt }: LoadingProps) {
  const [messageIndex, setMessageIndex] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const tLoading = useTranslations('tools.loading');

  const messages = tLoading.raw(variant) as string[];
  const colors = FEATURE_COLORS[variant];

  // Advance through the messages once and hold on the last one: looping back to
  // "Leyendo tu CV…" after "Casi listo…" reads as starting over.
  const lastIndex = Math.max(0, messages.length - 1);
  useEffect(() => {
    if (messageIndex >= lastIndex) return;
    const timer = setTimeout(() => setMessageIndex((prev) => Math.min(prev + 1, lastIndex)), 2500);
    return () => clearTimeout(timer);
  }, [messageIndex, lastIndex]);

  // Elapsed timer: ticks once per second from the server-side job creation time.
  // `now` is seeded at mount, so the first tick is at most one second late.
  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  const currentMessage = messages[Math.min(messageIndex, lastIndex)];
  const statusLabel = status === 'processing' ? tLoading('status.processing') : tLoading('status.pending');
  const elapsed = startedAt === undefined ? null : formatElapsed(now - startedAt);
  const expectedHint = EXPECTED_HINT_FEATURES.has(variant) ? tLoading(`expected.${variant}`) : null;

  return (
    <m.div
      {...staggerItem}
      exit={{ opacity: 0, y: -20 }}
      className="bg-card border border-border rounded-lg p-5 sm:p-8 text-center"
    >
      <div className="min-h-8 mb-6">
        <AnimatePresence mode="wait">
          <m.p
            key={messageIndex}
            {...staggerItemSubtle}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: ANIMATION.duration.fast }}
            className="text-lg font-normal text-foreground"
          >
            {currentMessage}
          </m.p>
        </AnimatePresence>
      </div>

      <div role="status" aria-live="polite" className="max-w-xs mx-auto">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className={cn('font-normal', colors.text)}>{statusLabel}</span>
          {/* Ticks every second: opt out of the polite live region so screen
              readers are not interrupted on every tick. */}
          {elapsed !== null && (
            <span aria-live="off" className="tabular-nums text-muted-foreground">
              {tLoading('elapsed', { time: elapsed })}
            </span>
          )}
        </div>
        {/* Indeterminate bar: the job has no measurable progress, so pulse
            instead of faking a percentage. */}
        <div aria-hidden="true" className="h-2 bg-secondary rounded-full overflow-hidden">
          <div className={cn('h-full w-full rounded-full animate-pulse motion-reduce:animate-none', colors.bg)} />
        </div>
        {/* One duration line: the expected range when the feature has one, the generic hint otherwise. */}
        <p className="text-xs text-muted-foreground mt-3">{expectedHint ?? tLoading('hint')}</p>
      </div>
    </m.div>
  );
}
