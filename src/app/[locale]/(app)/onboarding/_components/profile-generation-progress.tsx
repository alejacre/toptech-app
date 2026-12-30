'use client';

import { useEffect, useState } from 'react';
import { Check, Circle, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { formatElapsed } from '@/components/loading';
import type { AiJobStatus } from '@/hooks/use-ai-job';
import { cn } from '@/lib/utils';

/**
 * The one AI wait of onboarding, at the end: what is done (every answer), what
 * is running (the profile, with the job's real status and elapsed time, ADR
 * 0002) and what comes next. No simulated percentage.
 */
export function ProfileGenerationProgress({
  answered,
  status,
  startedAt,
}: {
  answered: number;
  status: AiJobStatus | null | undefined;
  startedAt: number | undefined;
}) {
  const t = useTranslations('onboarding.generating');
  const tLoading = useTranslations('tools.loading');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  const steps = [
    { id: 'answers', label: t('answers', { count: answered }), state: 'done' as const },
    { id: 'profile', label: t('profile'), state: 'active' as const },
    { id: 'next', label: t('next'), state: 'pending' as const },
  ];

  return (
    <section aria-labelledby="profile-generation-title" className="rounded-lg border border-border bg-card p-5 sm:p-6">
      <h2 id="profile-generation-title" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>

      <ol className="mt-5 space-y-3">
        {steps.map((step) => (
          <li
            key={step.id}
            className="flex items-center gap-3 text-sm"
            aria-current={step.state === 'active' ? 'step' : undefined}
          >
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full border',
                step.state === 'done' && 'border-success bg-success text-success-foreground',
                step.state === 'active' && 'border-accent bg-accent/10 text-accent-link',
                step.state === 'pending' && 'border-border text-muted-foreground',
              )}
            >
              {step.state === 'done' && <Check className="size-4" aria-hidden="true" />}
              {step.state === 'active' && (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              )}
              {step.state === 'pending' && <Circle className="size-3" aria-hidden="true" />}
            </span>
            <span className={cn(step.state === 'pending' ? 'text-muted-foreground' : 'text-foreground')}>
              {step.label}
            </span>
          </li>
        ))}
      </ol>

      <div role="status" aria-live="polite" className="mt-5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-accent-link">
            {status === 'processing' ? tLoading('status.processing') : tLoading('status.pending')}
          </span>
          {startedAt !== undefined && (
            <span aria-live="off" className="tabular-nums text-muted-foreground">
              {tLoading('elapsed', { time: formatElapsed(now - startedAt) })}
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t('hint')}</p>
      </div>
    </section>
  );
}
