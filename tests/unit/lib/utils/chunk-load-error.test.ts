import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPageLeaveTracking, isChunkLoadError, reloadOnceForChunkError } from '@/lib/utils/chunk-load-error';

/**
 * Every `render_error` on `/` in production `errorLogs` was a stale bundle after a
 * deploy (`Failed to load chunk … from module …`). Those are fixed by a reload
 * and must not reach the ops table; a build that is still broken after the
 * reload must still surface, so the reload happens once per tab.
 */
describe('isChunkLoadError', () => {
  it('recognises the shapes Next/Turbopack emit', () => {
    const named = new Error('x');
    named.name = 'ChunkLoadError';
    expect(isChunkLoadError(named)).toBe(true);
    expect(
      isChunkLoadError(new Error('Failed to load chunk /_next/static/immutable/chunks/3gq.js from module 964893')),
    ).toBe(true);
    expect(isChunkLoadError(new Error('Loading chunk 123 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module: https://x/y.js'))).toBe(true);
  });

  it('leaves real render errors alone', () => {
    expect(isChunkLoadError(new Error('e.sections.map is not a function'))).toBe(false);
    expect(isChunkLoadError(new Error("Failed to construct 'WebSocket'"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError('Failed to load chunk')).toBe(false);
  });
});

describe('reloadOnceForChunkError', () => {
  const reload = vi.fn();

  beforeEach(() => {
    window.sessionStorage.clear();
    reload.mockClear();
    vi.stubGlobal('location', { ...window.location, reload });
  });
  afterEach(() => {
    // Back to a live page for the next test.
    window.dispatchEvent(new Event('pageshow'));
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reloads the first time and refuses the second time in the same tab', () => {
    expect(reloadOnceForChunkError()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(reloadOnceForChunkError()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // WebKit cancels a page's chunk requests when the visitor navigates away; a
  // reload there would cancel their navigation and bounce them back.
  it('does not reload while the visitor is leaving the page, and keeps the guard', () => {
    installPageLeaveTracking();
    window.dispatchEvent(new Event('beforeunload'));

    expect(reloadOnceForChunkError()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('toptech:chunk-reload')).toBeNull();

    // Back from the back/forward cache, a stale chunk reloads again.
    window.dispatchEvent(new Event('pageshow'));
    expect(reloadOnceForChunkError()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads again once a leave confirmation keeps the visitor on the page', () => {
    vi.useFakeTimers();
    installPageLeaveTracking();
    const leave = new Event('beforeunload', { cancelable: true });
    leave.preventDefault();
    window.dispatchEvent(leave);
    vi.runAllTimers();

    expect(reloadOnceForChunkError()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
