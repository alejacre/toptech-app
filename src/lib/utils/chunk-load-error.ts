/**
 * A stale client after a deploy asks for a chunk hash the new build no longer
 * serves. The fix is a fresh page load, not an error report: every such report
 * in `errorLogs` was a browser or crawler holding a pre-deploy bundle.
 */
const CHUNK_LOAD_PATTERN =
  /ChunkLoadError|Failed to load chunk|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module/i;

export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  return (
    (typeof name === 'string' && name === 'ChunkLoadError') ||
    (typeof message === 'string' && CHUNK_LOAD_PATTERN.test(message))
  );
}

const RELOAD_GUARD_KEY = 'toptech:chunk-reload';

let leavingPage = false;
let leaveTrackingInstalled = false;

/**
 * Leaving a page cancels its in-flight chunk requests (WebKit does so as soon
 * as the next navigation starts), and the lazy imports waiting on them reject
 * with a ChunkLoadError while the old document is still alive. That is not a
 * stale bundle: reloading there restarts the old page and cancels the
 * navigation the visitor asked for. Track when the page is being left so
 * `reloadOnceForChunkError` can tell the two apart.
 */
export function installPageLeaveTracking(): void {
  if (leaveTrackingInstalled || typeof window === 'undefined') return;
  leaveTrackingInstalled = true;
  window.addEventListener('beforeunload', (event) => {
    leavingPage = true;
    // A leave confirmation (unsaved resume edits) can keep the visitor here.
    setTimeout(() => {
      if (event.defaultPrevented) leavingPage = false;
    }, 0);
  });
  // Restored from the back/forward cache: the page is live again.
  window.addEventListener('pageshow', () => {
    leavingPage = false;
  });
}

/**
 * Reload once per tab for a stale-chunk error. Returns true when a page load
 * replaces this document (the caller should neither render nor report): either
 * the reload issued here, or the navigation already under way because the
 * visitor is leaving, which needs no reload and does not use up the guard.
 * Returns false when this tab already reloaded for the same reason, so a
 * genuinely broken build still surfaces instead of looping.
 */
export function reloadOnceForChunkError(): boolean {
  if (typeof window === 'undefined') return false;
  if (leavingPage) return true;
  try {
    if (window.sessionStorage.getItem(RELOAD_GUARD_KEY)) return false;
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Storage blocked (private mode / crawler): reload anyway, the guard is best effort.
  }
  window.location.reload();
  return true;
}
