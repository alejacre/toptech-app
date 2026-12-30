'use client';

import { useSyncExternalStore } from 'react';
import { useHasCookieDecision } from '@/lib/consent';

/**
 * The order of the overlays a first visit can stack on one screen, owned here
 * so no overlay needs to know about the others: the cookie banner first, then
 * the guided tour, then toasts and floating prompts.
 *
 * - The cookie banner shows unless a tour is open (one started by hand, before
 *   the visitor answered, covers the page; the banner returns when it ends).
 * - An automatic tour waits until the visitor answered the banner.
 * - Toasts (new badge, the landing's floating CTA) wait for both.
 * - The assistant (launcher and panel) steps aside while a tour is open.
 */
export type FirstVisitOverlay = 'cookieBanner' | 'tour' | 'toast' | 'assistant';

let tourOpen = false;
const listeners = new Set<() => void>();

/** The tour reports here whether it is on screen. */
export function setTourOverlayOpen(open: boolean): void {
  if (tourOpen === open) return;
  tourOpen = open;
  for (const listener of listeners) listener();
}

function subscribeTour(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether `overlay` may show now, given the ones before it in the order. */
export function useOverlayTurn(overlay: FirstVisitOverlay): boolean {
  const cookieDecided = useHasCookieDecision();
  const tourShowing = useSyncExternalStore(
    subscribeTour,
    () => tourOpen,
    () => false,
  );
  switch (overlay) {
    case 'cookieBanner':
      return !tourShowing;
    case 'tour':
      return cookieDecided;
    case 'toast':
      return cookieDecided && !tourShowing;
    case 'assistant':
      return !tourShowing;
  }
}
