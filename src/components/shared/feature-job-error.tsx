'use client';

import { AlertTriangle, MessageSquare, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const REPORT_EMAIL = 'admin@toptech.es';

interface FeatureJobErrorProps {
  message: string;
  onRetry: () => void;
  /** Custom report handler; when omitted and `reportFeatureName` is set, a prefilled mailto opens. */
  onReport?: () => void;
  /** Human-readable feature name (from `errors.featureNames.*`) used in the default report email. */
  reportFeatureName?: string;
  className?: string;
}

/**
 * Shared failure state for asynchronous AI jobs (salary, brand boost, cover
 * letter...). Unlike the inline `ErrorAlert`, it always offers a way out:
 * retry (clear the error and let the user resubmit) and, optionally, report.
 */
export function FeatureJobError({ message, onRetry, onReport, reportFeatureName, className }: FeatureJobErrorProps) {
  const t = useTranslations('errors.jobError');
  const handleReport =
    onReport ??
    (reportFeatureName
      ? () => {
          const subject = encodeURIComponent(t('reportSubject', { feature: reportFeatureName }));
          const body = encodeURIComponent(t('reportBody', { feature: reportFeatureName }));
          window.location.assign(`mailto:${REPORT_EMAIL}?subject=${subject}&body=${body}`);
        }
      : undefined);

  return (
    <div
      role="alert"
      className={cn('relative overflow-hidden rounded-lg border border-border bg-card p-4 md:p-5', className)}
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-accent" />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/10">
          <AlertTriangle aria-hidden="true" className="size-5 text-destructive" />
        </div>
        <div className="min-w-0 flex-1 text-left">
          <h2 className="font-display text-base font-bold text-foreground">{t('title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground break-words">{message}</p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" size="sm" onClick={onRetry} className="gap-1.5">
              <RotateCcw aria-hidden="true" className="size-3.5" />
              {t('retry')}
            </Button>
            {handleReport && (
              <Button type="button" variant="ghost" size="sm" onClick={handleReport} className="gap-1.5">
                <MessageSquare aria-hidden="true" className="size-3.5" />
                {t('report')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
