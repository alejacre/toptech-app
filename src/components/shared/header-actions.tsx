'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

/**
 * Where page-wide controls that would otherwise float over the content (the
 * assistant launcher, the tool history button) go while the mobile top bar is
 * shown (below `lg`): into that bar, so on phones and tablets they never cover
 * a field or a button. The shells render `HeaderActionsSlot`; the controls
 * render `InHeaderActions` and keep their floating version for `lg` and up.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function setSlot(element: HTMLElement | null): void {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The mounted slot, or null when no shell header is rendered (the controls then float everywhere). */
export function useHeaderActionsSlot(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
}

export function HeaderActionsSlot({ className }: { className?: string }) {
  return (
    <div
      ref={(element) => {
        setSlot(element);
        return () => {
          if (slot === element) setSlot(null);
        };
      }}
      className={cn('flex items-center', className)}
    />
  );
}

/** Renders `children` into the shell header slot, if there is one. */
export function InHeaderActions({ children }: { children: ReactNode }) {
  const target = useHeaderActionsSlot();
  return target ? createPortal(children, target) : null;
}

/** Class for a control's floating version: only from `lg` up when the header holds it below that. */
export function floatingVisibility(hasHeaderSlot: boolean): string {
  return hasHeaderSlot ? 'hidden lg:block' : '';
}
