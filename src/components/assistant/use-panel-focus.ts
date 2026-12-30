'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** On touch screens focusing the input would pop the keyboard over the sheet, so the panel itself takes focus. */
const TOUCH_QUERY = '(pointer: coarse)';

function isTouch(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(TOUCH_QUERY).matches;
}

function isVisible(element: HTMLElement): boolean {
  return element.getClientRects().length > 0;
}

/**
 * Keyboard focus for the non-modal assistant panel (Escape only works while
 * focus is inside it):
 * - opening moves focus into the panel (its input; the panel itself on touch screens);
 * - when the focused control disappears or is disabled (Nueva conversación,
 *   Hacerlo turning into "Hecho", Send while a reply loads), focus goes back
 *   to the same place instead of falling to the page;
 * - closing returns it to whichever launcher is on screen.
 * Focus is only pulled back while the user is working in the panel: a click
 * or Tab out to the page leaves it there.
 */
export function usePanelFocus({
  isOpen,
  panelRef,
  inputRef,
  launcherRefs,
}: {
  isOpen: boolean;
  panelRef: RefObject<HTMLElement | null>;
  inputRef: RefObject<HTMLElement | null>;
  launcherRefs: ReadonlyArray<RefObject<HTMLElement | null>>;
}): { onClose: () => void } {
  const inside = useRef(false);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    // Opening counts as working in the panel, so the check below moves focus in.
    inside.current = true;
    const track = (event: Event) => {
      const target = event.target as Node | null;
      if (target === document.body) return;
      inside.current = !!target && !!panelRef.current?.contains(target);
    };
    document.addEventListener('pointerdown', track, true);
    document.addEventListener('focusin', track, true);
    return () => {
      document.removeEventListener('pointerdown', track, true);
      document.removeEventListener('focusin', track, true);
    };
  }, [isOpen, panelRef]);

  // After every render: an action may have removed or disabled the focused control.
  useEffect(() => {
    if (isOpen) {
      const panel = panelRef.current;
      if (!panel || !inside.current) return;
      const active = document.activeElement;
      const lost = !panel.contains(active) || (active instanceof HTMLButtonElement && active.disabled);
      if (!lost) return;
      const input = inputRef.current;
      (isTouch() || !input ? panel : input).focus({ preventScroll: true });
      return;
    }
    if (!returnFocus.current) return;
    returnFocus.current = false;
    const launchers = launcherRefs.map((ref) => ref.current).filter((el): el is HTMLElement => !!el?.isConnected);
    (launchers.find(isVisible) ?? launchers[0])?.focus();
  });

  return {
    onClose: () => {
      returnFocus.current = true;
    },
  };
}
