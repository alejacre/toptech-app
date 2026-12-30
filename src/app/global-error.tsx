'use client';

import { useEffect, useRef } from 'react';
// global-error replaces the root layout, so it does not get the root layout's stylesheet:
// without this import the tokens and utility classes below render unstyled.
import './globals.css';
import { Button } from '@/components/ui/button';
import { fontVariables } from '@/lib/fonts';
import { detectLocaleFromPathname, getGlobalErrorCopy } from '@/lib/i18n/global-error-copy';
import { isChunkLoadError, reloadOnceForChunkError } from '@/lib/utils/chunk-load-error';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const reportedRef = useRef(false);
  const locale = detectLocaleFromPathname(typeof window !== 'undefined' ? window.location.pathname : undefined);
  const copy = getGlobalErrorCopy(locale);

  useEffect(() => {
    console.error('Global error:', error);

    // A stale bundle after a deploy is fixed by reloading, not by a report.
    if (isChunkLoadError(error) && reloadOnceForChunkError()) return;

    if (!reportedRef.current) {
      reportedRef.current = true;
      fetch('/api/error-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feature: 'global',
          errorType: 'render_error',
          errorMessage: error.message,
          errorStack: error.stack,
          phase: 'render',
        }),
      }).catch((e) => console.warn('Global error reporting failed:', e));
    }
  }, [error]);

  return (
    <html lang={locale} className={fontVariables}>
      <body className="m-0 font-sans flex items-center justify-center min-h-screen bg-background text-foreground">
        <div className="text-center max-w-[400px] p-6">
          <h2 className="text-xl font-bold mb-2">{copy.title}</h2>
          <p className="text-muted-foreground mb-6">{copy.description}</p>
          <Button type="button" onClick={reset}>
            {copy.retry}
          </Button>
        </div>
      </body>
    </html>
  );
}
