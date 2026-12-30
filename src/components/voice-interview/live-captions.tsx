'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Keyboard } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CaptionTurn } from './lib/captions';

interface LiveCaptionsProps {
  turns: CaptionTurn[];
  className?: string;
}

/** How close to the bottom (px) still counts as "following along". */
const FOLLOW_THRESHOLD_PX = 48;

/**
 * Both sides of the conversation as it happens. Follows the latest line
 * unless the reader has scrolled up to re-read something.
 */
export function LiveCaptions({ turns, className }: LiveCaptionsProps) {
  const t = useTranslations('tools.mockInterview.call');
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const visible = turns.filter((turn) => turn.text.trim().length > 0);
  const lastText = visible.at(-1)?.text ?? '';
  // Screen readers hear finished turns only: streaming partials would repeat half sentences.
  const lastFinal = visible.findLast((turn) => turn.final);
  const announcement = lastFinal
    ? `${lastFinal.speaker === 'interviewer' ? t('interviewerName') : t('you')}: ${lastFinal.text}`
    : '';

  useEffect(() => {
    const node = scrollRef.current;
    if (node && followRef.current) node.scrollTop = node.scrollHeight;
  }, [visible.length, lastText]);

  return (
    <>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const node = event.currentTarget;
          followRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < FOLLOW_THRESHOLD_PX;
        }}
        role="log"
        aria-live="off"
        aria-label={t('captionsTitle')}
        tabIndex={0}
        className={cn(
          'overflow-y-auto overscroll-contain rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        {visible.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground text-pretty">{t('captionsEmpty')}</p>
        ) : (
          <ol className="space-y-4">
            {visible.map((turn) => {
              const isInterviewer = turn.speaker === 'interviewer';
              const live = !turn.final;
              return (
                <li
                  key={turn.id}
                  className={cn(
                    'flex flex-col gap-1.5',
                    isInterviewer ? 'items-start pr-6 md:pr-10' : 'items-end pl-6 md:pl-10',
                  )}
                >
                  <span className="flex items-center gap-1.5 px-1 text-xs font-bold text-muted-foreground">
                    {isInterviewer ? t('interviewerName') : t('you')}
                    {turn.typed && (
                      <span className="inline-flex items-center gap-1 font-normal">
                        <Keyboard className="size-3" aria-hidden="true" />
                        {t('typed')}
                      </span>
                    )}
                    {live && <span className="sr-only">{t('captionLive')}</span>}
                  </span>
                  <p
                    className={cn(
                      'rounded-lg border px-3.5 py-2.5 text-base leading-relaxed text-foreground text-pretty transition-colors duration-300 motion-reduce:transition-none',
                      isInterviewer ? 'rounded-tl-md bg-secondary' : 'rounded-tr-md bg-accent/10',
                      live ? 'border-accent/60' : 'border-transparent',
                    )}
                  >
                    {turn.text}
                    {live && (
                      <span
                        className="ml-1 inline-block h-4 w-0.5 translate-y-0.5 bg-accent motion-safe:animate-pulse"
                        aria-hidden="true"
                      />
                    )}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </>
  );
}
