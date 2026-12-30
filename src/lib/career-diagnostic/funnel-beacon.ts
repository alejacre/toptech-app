import { readStoredTouch } from '../acquisition';
import type { DiagnosticFunnelStep } from './fields';
import { readDiagnosticOrigin, type DiagnosticOrigin } from './origin';

/** Where this visit came from, read in the browser (URL campaign, else stored first touch). */
export function currentDiagnosticOrigin(): DiagnosticOrigin {
  return readDiagnosticOrigin(window.location.href, document.referrer, window.location.hostname, readStoredTouch());
}

const reported = new Set<string>();

/**
 * Report a funnel step once per page load (going back and forth does not
 * count twice). Fire and forget: the funnel never blocks the diagnostic.
 */
export function reportDiagnosticStep(step: DiagnosticFunnelStep, formVersion: string): void {
  const key = `${formVersion}:${step}`;
  if (reported.has(key)) return;
  reported.add(key);
  const body = JSON.stringify({ step, formVersion, origin: currentDiagnosticOrigin() });
  void fetch('/api/career-diagnostic/funnel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}
