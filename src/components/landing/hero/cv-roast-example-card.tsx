'use client';

import { useTranslations } from 'next-intl';
import { ScoreCircle } from '@/components/shared/score-circle';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

/**
 * Illustrative CV Roast result used as the product visual. The numbers are
 * sample data, labelled as such on the card, and never belong to a real user.
 * The score does not count up: the server HTML must already hold the real number.
 */
const EXAMPLE_SCORE = 58;
const ISSUE_TONES = ['danger', 'warning', 'success'] as const;

interface ExampleIssue {
  title: string;
  detail: string;
}

export function CvRoastExampleCard({ className }: { className?: string }): React.ReactNode {
  const t = useTranslations('landing.howItWorks.example');
  const issues = t.raw('issues') as ExampleIssue[];

  return (
    <figure
      aria-label={`${t('title')}, ${t('badge')}`}
      className={cn('rounded-lg border border-border/60 bg-background p-5 shadow-lg sm:p-6', className)}
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <p className="font-display font-bold text-foreground">{t('title')}</p>
        <span className="rounded-full border border-border px-2.5 py-0.5 text-xs font-bold text-muted-foreground">
          {t('badge')}
        </span>
      </div>

      <div className="mb-4 flex items-center gap-5">
        <ScoreCircle score={EXAMPLE_SCORE} size="lg" showRing animate={false} label={t('scoreLabel')} />
        <p className="text-sm leading-relaxed">
          <span className="block font-bold text-foreground">{t('verdict')}</span>
          <span className="text-muted-foreground">{t('verdictDetail')}</span>
        </p>
      </div>

      <ul className="divide-y divide-border/60">
        {issues.map((issue, i) => (
          <li key={issue.title} className="flex gap-3 py-3 text-sm leading-relaxed">
            <span
              aria-hidden="true"
              className={cn('mt-1.5 size-2 shrink-0 rounded-full', STATUS_COLORS[ISSUE_TONES[i] ?? 'neutral'].bg)}
            />
            <span>
              <span className="font-bold text-foreground">{issue.title}</span>{' '}
              <span className="text-muted-foreground">{issue.detail}</span>
            </span>
          </li>
        ))}
      </ul>

      <p className="border-t border-border/60 pt-4 text-sm text-foreground">
        <span className="font-bold">{t('nextStep')}</span> {t('nextStepDetail')}
      </p>
    </figure>
  );
}
