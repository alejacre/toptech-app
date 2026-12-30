'use client';

import { useRef } from 'react';

type FocusHandler = (event: Event) => void;

/**
 * Radix dialogs return focus to their `Trigger` on close. Dialogs opened from
 * state (no Trigger) lose focus to `<body>` instead. Spread the returned
 * handlers on the dialog content: it remembers the element focused when the
 * dialog opened and puts focus back there on close, while it is still on the page.
 * `fallback` names where focus goes when that element is gone (a drawer that closed).
 */
export function useReturnFocus({
  onOpenAutoFocus,
  onCloseAutoFocus,
  fallback,
}: { onOpenAutoFocus?: FocusHandler; onCloseAutoFocus?: FocusHandler; fallback?: () => HTMLElement | null } = {}) {
  const opener = useRef<HTMLElement | null>(null);

  return {
    onOpenAutoFocus: (event: Event) => {
      // Runs before focus moves into the dialog, so the opener still has it.
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event);
      const opened = opener.current;
      opener.current = null;
      const target = opened?.isConnected && opened !== document.body ? opened : (fallback?.() ?? null);
      if (event.defaultPrevented || !target) return;
      event.preventDefault();
      target.focus();
    },
  };
}
