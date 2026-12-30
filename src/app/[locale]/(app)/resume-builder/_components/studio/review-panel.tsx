'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import type { ReviewIssue, ReviewLevel } from '@/lib/resume/review';

const LEVELS: ReviewLevel[] = ['must', 'should', 'nice'];

function verdictKey(score: number): 'ready' | 'almost' | 'shaping' | 'start' {
  if (score >= 85) return 'ready';
  if (score >= 70) return 'almost';
  if (score >= 50) return 'shaping';
  return 'start';
}

interface ReviewPanelProps {
  issues: ReviewIssue[];
  score: number;
  assistDisabled: boolean;
  onGo: (issue: ReviewIssue) => void;
  onFix: (issue: ReviewIssue) => void;
  /** The roast's own quick wins, when the document came from one. */
  children?: React.ReactNode;
}

/**
 * What to fix next, most important first. The review is deterministic and
 * free; "Fix with AI" is the only button here that spends an assist.
 */
export function ReviewPanel({ issues, score, assistDisabled, onGo, onFix, children }: ReviewPanelProps) {
  const t = useTranslations('tools.resumeBuilder.review');
  return (
    <div className="space-y-6">
      <div>
        <h2 className={cn('font-display text-lg font-bold', getScoreColors(score).text)}>
          {t(`verdict.${verdictKey(score)}`)}
        </h2>
        <p className="text-sm text-muted-foreground">{t('freeNote')}</p>
      </div>

      {issues.length === 0 && <p className="text-sm text-muted-foreground">{t('nothingLeft')}</p>}

      {LEVELS.map((level) => {
        const list = issues.filter((issue) => issue.level === level);
        if (list.length === 0) return null;
        return (
          <section key={level} aria-labelledby={`review-${level}`} className="space-y-2">
            <h3 id={`review-${level}`} className="font-bold text-foreground">
              {t(`levels.${level}`)}
            </h3>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card px-4">
              {list.map((issue) => (
                <li key={issue.id} className="space-y-1 py-3">
                  <p className="text-sm text-foreground">{t(`issues.${issue.key}.title`, issue.params)}</p>
                  <p className="text-xs text-muted-foreground">{t(`issues.${issue.key}.detail`, issue.params)}</p>
                  <div className="flex flex-wrap gap-1 pt-1">
                    <Button type="button" size="xs" variant="ghost" onClick={() => onGo(issue)}>
                      {t('goToField')}
                    </Button>
                    {issue.aiFix && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={assistDisabled}
                        onClick={() => onFix(issue)}
                      >
                        {t('fixWithAi')}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {children}
    </div>
  );
}
