'use client';

import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { VoiceCoachTip } from './types';

/** What the live coach said during the call, folded like the transcript: reference, not verdict. */
export function VoiceCoachTips({ tips }: { tips: VoiceCoachTip[] }) {
  const t = useTranslations('tools.mockInterview.voiceReport');

  if (tips.length === 0) return null;

  return (
    <section aria-labelledby="voice-report-coach">
      <details className="group border-t border-border">
        <summary
          className={cn(
            'flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden',
            'rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          )}
        >
          <span id="voice-report-coach" className="font-display text-lg font-bold text-foreground">
            {t('coachTipsTitle')}
          </span>
          <ChevronDown
            aria-hidden
            className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>

        <div className="space-y-4 pb-2 pt-2">
          <ol className="divide-y divide-border">
            {tips.map((tip, index) => (
              // Tips are sorted once and never reorder; turn plus position is the identity.
              <li key={`${tip.turnIndex}-${index}`} className="space-y-1 py-4 first:pt-0 last:pb-0">
                {tip.question && (
                  <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                    <span className="font-bold">{t('coachTipsQuestionLabel')}</span> {tip.question}
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">{tip.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </details>
    </section>
  );
}
