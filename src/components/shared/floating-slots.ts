'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Controls floating over the bottom edge. The mobile sticky action bar and tab
 * bar register `bottomBar`, so the assistant launcher stacks above them; the
 * launcher registers `launcher`, so the page content leaves room under its
 * last row. The tab bar also registers `tabBar`, so the sticky action bar
 * stacks above it. A full-screen view (the live voice call, the CV editor)
 * registers `fullScreen`, so the tab bar steps aside while it is on screen.
 * (The tool history button sits under the tool title, so it never floats.)
 */
export type FloatingSlot = 'bottomBar' | 'launcher' | 'tabBar' | 'fullScreen';
export type OccupiedFloatingSlots = Readonly<Record<FloatingSlot, boolean>>;

const counts: Record<FloatingSlot, number> = { bottomBar: 0, launcher: 0, tabBar: 0, fullScreen: 0 };
const listeners = new Set<() => void>();
const EMPTY: OccupiedFloatingSlots = { bottomBar: false, launcher: false, tabBar: false, fullScreen: false };
let snapshot: OccupiedFloatingSlots = EMPTY;

function emit(): void {
  snapshot = {
    bottomBar: counts.bottomBar > 0,
    launcher: counts.launcher > 0,
    tabBar: counts.tabBar > 0,
    fullScreen: counts.fullScreen > 0,
  };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Mark `slot` as occupied while the calling component is mounted. */
export function useFloatingSlot(slot: FloatingSlot): void {
  useEffect(() => {
    counts[slot] += 1;
    emit();
    return () => {
      counts[slot] -= 1;
      emit();
    };
  }, [slot]);
}

/**
 * Claim the whole phone screen while the calling component is mounted: the
 * mobile tab bar hides. Used by views that are full-screen by state, not URL
 * (the voice call renders inline on /mock-interview).
 */
export function useFullScreenView(): void {
  useFloatingSlot('fullScreen');
}

export function useOccupiedFloatingSlots(): OccupiedFloatingSlots {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY,
  );
}

/** Rendered while the assistant launcher floats, so the content makes room for it. */
export function AssistantLauncherSlot(): null {
  useFloatingSlot('launcher');
  return null;
}

/**
 * Bottom padding of the signed-in content, so nothing actionable ends under a
 * floating control. The launcher is 3rem tall at 1.5rem from the edge on
 * desktop (pb-20 clears it). Where the 4.5rem tab bar shows (below lg) the
 * launcher sits in the top bar instead (floatingVisibility), so only the tab
 * bar needs room there.
 */
export function contentBottomPadding({ launcher, bottomNav }: { launcher: boolean; bottomNav: boolean }): string {
  if (bottomNav) {
    return launcher
      ? 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-20'
      : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0';
  }
  return launcher ? 'pb-20' : '';
}
