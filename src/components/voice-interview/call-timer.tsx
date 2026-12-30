'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { formatClock } from './lib/call-protocol';

interface CallTimerProps {
  elapsedSeconds: number;
  plannedSeconds: number;
  className?: string;
}

const RADIUS = 18;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** The last stretch turns the ring amber, like the interviewer's own two-minute cue. */
const WARNING_SECONDS = 120;

/** Elapsed time as a ring that fills toward the planned length, with what is left. */
export function CallTimer({ elapsedSeconds, plannedSeconds, className }: CallTimerProps) {
  const t = useTranslations('tools.mockInterview.call');
  if (plannedSeconds <= 0) return null;
  const progress = Math.min(1, elapsedSeconds / plannedSeconds);
  const remaining = Math.max(0, plannedSeconds - elapsedSeconds);
  const remainingMinutes = Math.ceil(remaining / 60);
  const late = remaining <= WARNING_SECONDS;

  return (
    <div className={cn('flex items-center gap-3', className)}>
      <svg viewBox="0 0 44 44" className="size-10 -rotate-90" aria-hidden="true">
        <circle cx="22" cy="22" r={RADIUS} fill="none" strokeWidth="4" className="stroke-border" />
        <circle
          cx="22"
          cy="22"
          r={RADIUS}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
          className={cn(
            'transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none',
            late ? 'stroke-warning' : 'stroke-accent',
          )}
        />
      </svg>
      <div className="text-left leading-tight">
        <p className="text-sm font-bold text-foreground tabular-nums">
          <span className="sr-only">{t('clockLabel')}: </span>
          {t('clock', { elapsed: formatClock(elapsedSeconds), planned: formatClock(plannedSeconds) })}
        </p>
        <p className="text-xs text-muted-foreground">
          {remaining > 0 ? t('timeLeft', { minutes: remainingMinutes }) : t('timeOver')}
        </p>
      </div>
    </div>
  );
}
