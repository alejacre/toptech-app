'use client';

import { useEffect, useRef } from 'react';
import { AlertTriangle, LayoutGrid, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { isChunkLoadError, reloadOnceForChunkError } from '@/lib/utils/chunk-load-error';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { IconCircle } from './icon-circle';

interface FeatureErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
  /** Key under errors.featureNames — resolved to a localized noun phrase. */
  featureNameKey: string;
  logPrefix?: string;
  feature?: string;
}

export function FeatureError({ error, reset, featureNameKey, logPrefix = 'Page', feature }: FeatureErrorProps) {
  const t = useTranslations('errors.featureError');
  const tNames = useTranslations('errors.featureNames');
  const featureName = tNames(featureNameKey);
  const reportError = useErrorReporter();
  const reportedRef = useRef(false);

  useEffect(() => {
    console.error(`${logPrefix} error:`, error);

    // A stale bundle after a deploy is fixed by reloading, not by a report.
    if (isChunkLoadError(error) && reloadOnceForChunkError()) return;

    if (feature && !reportedRef.current) {
      reportedRef.current = true;
      reportError({ feature, errorType: 'render_error', error, phase: 'render' });
    }
  }, [error, logPrefix, feature, reportError]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <IconCircle icon={AlertTriangle} tone="danger" className="mx-auto mb-6" />
        <h2 className="font-display text-xl font-bold text-foreground mb-2">{t('title')}</h2>
        <p className="text-muted-foreground mb-6">{t('message', { featureName })}</p>
        {/* Retry is the primary; the tools list is always a way out when retrying keeps failing. */}
        <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Button onClick={reset} size="lg">
            <RotateCcw className="size-4 mr-2" />
            {t('retry')}
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link href="/tools">
              <LayoutGrid className="size-4 mr-2" aria-hidden="true" />
              {t('back')}
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
