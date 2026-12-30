'use client';

import { useEffect } from 'react';

export function ServiceWorkerRegistration() {
  useEffect(() => {
    // Dev chunks keep stable names between rebuilds, so the worker's cache-first
    // asset cache would serve stale code; only production builds hash them.
    if (process.env.NODE_ENV !== 'production') return;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service worker registration failed:', e));
    }
  }, []);

  return null;
}
