'use client';

import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { VoiceTranscriptTurn } from './types';

/** The full call, folded by default: the report reads first, the transcript is reference. */
export function VoiceTranscript({ turns }: { turns: VoiceTranscriptTurn[] }) {
  const t = useTranslations('tools.mockInterview.voiceReport');

  if (turns.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('transcriptEmpty')}</p>;
  }

  return (
    <details className="group border-t border-border">
      <summary
        className={cn(
          'flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden',
          'rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        )}
      >
        <span className="font-display text-lg font-bold text-foreground">{t('transcriptToggle')}</span>
        <ChevronDown
          aria-hidden
          className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>

      <ol className="space-y-4 pb-2 pt-2">
        {turns.map((turn, index) => {
          const isCandidate = turn.speaker === 'candidate';
          return (
            // Turns repeat ("Sí", "Vale") and never reorder, so the position is the identity.
            <li key={index} className="grid gap-1 sm:grid-cols-[6rem_1fr] sm:gap-4">
              <span className={cn('text-sm font-bold', isCandidate ? 'text-foreground' : 'text-accent-link')}>
                {isCandidate ? t('speakerCandidate') : t('speakerInterviewer')}
                {turn.typed && <span className="ml-1 font-normal text-muted-foreground">({t('typedMarker')})</span>}
              </span>
              <p
                className={cn(
                  'whitespace-pre-wrap break-words leading-relaxed',
                  isCandidate ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {turn.text}
              </p>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
