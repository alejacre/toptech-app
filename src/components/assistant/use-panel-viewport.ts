'use client';

import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';

/** Below Tailwind's `sm`, the assistant is a full-screen sheet instead of a floating window. */
const SHEET_QUERY = '(max-width: 639px)';

export interface SheetBox {
  top: number;
  height: number;
}

/**
 * The part of the screen the on-screen keyboard leaves visible, on phones only.
 * iOS keeps the layout viewport full height when the keyboard opens, so a
 * `fixed inset-0` sheet would hide its input behind the keyboard; sizing the
 * sheet to the visual viewport keeps the input and the close button on screen.
 * Returns null on wider screens or without the Visual Viewport API.
 */
export function useSheetBox(active: boolean): SheetBox | null {
  const box = useSyncExternalStore(subscribeSheetBox, readSheetBox, () => null);
  return active ? box : null;
}

function subscribeSheetBox(onChange: () => void): () => void {
  const viewport = window.visualViewport;
  const media = typeof window.matchMedia === 'function' ? window.matchMedia(SHEET_QUERY) : null;
  viewport?.addEventListener('resize', onChange);
  viewport?.addEventListener('scroll', onChange);
  media?.addEventListener('change', onChange);
  return () => {
    viewport?.removeEventListener('resize', onChange);
    viewport?.removeEventListener('scroll', onChange);
    media?.removeEventListener('change', onChange);
  };
}

/** Same object while nothing moved, as useSyncExternalStore requires. */
let lastBox: SheetBox | null = null;

function readSheetBox(): SheetBox | null {
  const viewport = window.visualViewport;
  if (!viewport || typeof window.matchMedia !== 'function' || !window.matchMedia(SHEET_QUERY).matches) return null;
  if (lastBox?.top !== viewport.offsetTop || lastBox.height !== viewport.height) {
    lastBox = { top: viewport.offsetTop, height: viewport.height };
  }
  return lastBox;
}

/**
 * Keep the newest message in view: scroll so it starts at the top of the list
 * (a long answer is read from its first line), or to the end when it is short.
 */
export function useFollowLatest(listRef: RefObject<HTMLElement | null>, key: unknown): void {
  useLayoutEffect(() => {
    const list = listRef.current;
    const latest = list?.querySelector<HTMLElement>('[data-latest]');
    if (!list) return;
    const end = list.scrollHeight - list.clientHeight;
    const top = latest ? Math.min(latest.offsetTop - list.offsetTop - 12, end) : end;
    list.scrollTo({ top: Math.max(top, 0) });
  }, [listRef, key]);
}
