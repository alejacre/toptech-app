'use client';

import { useTranslations } from 'next-intl';
import { ChevronDown, Lightbulb } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CoachTip } from '@/hooks/use-live-coach';

interface LiveCoachPanelProps {
  tips: CoachTip[];
  /** Mobile: a small card that expands; desktop: an open panel. */
  variant: 'panel' | 'card';
  className?: string;
}

function TipText({ tip, size }: { tip: CoachTip; size: 'lg' | 'sm' }) {
  return (
    <p
      className={cn(
        'text-pretty leading-relaxed text-foreground',
        size === 'lg' ? 'text-sm md:text-base' : 'text-sm text-muted-foreground',
      )}
    >
      {tip.text}
      {tip.streaming && (
        <span
          className="ml-1 inline-block h-3.5 w-0.5 translate-y-0.5 bg-accent motion-safe:animate-pulse"
          aria-hidden="true"
        />
      )}
    </p>
  );
}

/**
 * Tips from the live coach, kept visibly apart from Marina: its own label,
 * its own quiet surface. The latest tip leads; earlier ones fold below.
 */
export function LiveCoachPanel({ tips, variant, className }: LiveCoachPanelProps) {
  const t = useTranslations('tools.mockInterview.call');
  const latest = tips.at(-1);
  const history = tips.slice(0, -1).reverse();
  const finished = tips.filter((tip) => !tip.streaming && tip.text);

  const header = (
    <span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs font-bold text-foreground">
      <Lightbulb className="size-4 text-accent-link" aria-hidden="true" />
      {t('coachLabel')}
    </span>
  );

  const body = (
    <div className="space-y-3">
      {latest ? (
        <TipText tip={latest} size="lg" />
      ) : (
        <p className="text-sm text-muted-foreground text-pretty">{t('coachEmpty')}</p>
      )}
      {history.length > 0 && (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md text-xs font-bold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {t('coachHistory', { count: history.length })}
            <ChevronDown
              className="size-3.5 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </summary>
          <ol className="mt-1 space-y-2 border-t border-border pt-2">
            {history.map((tip) => (
              <li key={tip.turnIndex}>
                <TipText tip={tip} size="sm" />
              </li>
            ))}
          </ol>
        </details>
      )}
      {/* Announce finished tips only: the streaming text would be read word by word. */}
      <p className="sr-only" aria-live="polite">
        {finished.at(-1)?.text ?? ''}
      </p>
    </div>
  );

  if (variant === 'card') {
    return (
      <details className={cn('group rounded-lg border border-accent/30 bg-accent/5', className)}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-2">
            {header}
            {latest && <span className="truncate text-xs text-muted-foreground group-open:hidden">{latest.text}</span>}
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </summary>
        <div className="px-3 pb-3">{body}</div>
      </details>
    );
  }

  return (
    <section aria-label={t('coachLabel')} className={cn('space-y-3 bg-accent/5 p-4 md:px-6', className)}>
      {header}
      {body}
    </section>
  );
}
