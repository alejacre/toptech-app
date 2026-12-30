'use client';

import { useCallback } from 'react';
import { collectBrowserContext } from '@/lib/utils/browser-context';
import { withoutSensitiveParams } from '@/lib/privacy/analytics-url';

interface ErrorReportOptions {
  feature: string;
  errorType: string;
  error: unknown;
  phase: string;
  cvFileSize?: number;
  cvFileType?: string;
  cvContentLength?: number;
  brutalityLevel?: string;
}

function extractErrorInfo(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

/**
 * Fire-and-forget error reporting. Posts to /api/error-log (rate limited,
 * bridge-gated) instead of calling Convex directly so browsers cannot write
 * to the ops table on their own.
 */
export function useErrorReporter() {
  return useCallback(({ error, ...rest }: ErrorReportOptions) => {
    if (typeof window === 'undefined') return;
    const { message, stack } = extractErrorInfo(error);

    fetch('/api/error-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        ...rest,
        errorMessage: message,
        errorStack: stack,
        browserInfo: collectBrowserContext(),
        pageUrl: withoutSensitiveParams(window.location.href),
      }),
    }).catch((e) => console.warn('Error reporting failed:', e));
  }, []);
}
