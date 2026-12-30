'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { m } from 'framer-motion';
import { Compass, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useMounted } from '@/hooks/use-mounted';
import { useOverlayTurn } from '@/lib/first-visit-overlays';
import { cn } from '@/lib/utils';
import { closeTour, dismissTour, startAutomaticTour, startTour, useOpenTour, type OpenTour } from './tour-state';
import { stepMessageKey } from './tour-steps';

// Space between the highlighted area and the card, and between the card and the window
// edge; the highlight is drawn slightly larger than its target.
const CARD_GAP = 12;
const VIEWPORT_MARGIN = 12;
const SPOTLIGHT_PADDING = 6;
// The highlight ring is drawn outside the box, so the box keeps this far from the window edge.
const SPOTLIGHT_INSET = 4;
// How long a step waits for a target that renders late (a panel still loading its data).
const TARGET_WAIT_MS = 3000;

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Step-by-step walkthrough that dims the page and highlights the area each step describes. */
export function GuidedTour() {
  const open = useOpenTour();
  const mounted = useMounted();
  if (!mounted || !open || open.plan.steps.length === 0) return null;
  return createPortal(<TourOverlay key={open.id} open={open} />, document.body);
}

/**
 * Opens the app tour by itself for a user who has not seen it, or not its newest steps,
 * and closes it when the user leaves the start screen.
 */
export function AutomaticTour() {
  const { user } = useCurrentUser();
  const userId = user?._id;
  const myTurn = useOverlayTurn('tour');

  useEffect(() => {
    if (!userId || !myTurn) return undefined;
    startAutomaticTour(userId);
    return () => dismissTour();
  }, [userId, myTurn]);

  return null;
}

/** Replays the app tour; `onStart` lets a drawer close itself first. */
export function TourButton({
  collapsed = false,
  onStart,
  className,
}: {
  collapsed?: boolean;
  onStart?: () => void;
  className?: string;
}) {
  const t = useTranslations('shell.tour');
  const { user } = useCurrentUser();
  const userId = user?._id;

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={!userId}
      onClick={() => {
        if (!userId) return;
        onStart?.();
        startTour(userId);
      }}
      className={cn(
        'w-full justify-start gap-3 text-muted-foreground hover:text-foreground',
        collapsed && 'justify-center',
        className,
      )}
      aria-label={collapsed ? t('replay') : undefined}
      title={collapsed ? t('replay') : undefined}
    >
      <Compass aria-hidden="true" />
      {!collapsed && <span className="text-sm">{t('replay')}</span>}
    </Button>
  );
}

// The first match that is actually on screen: hidden copies of an area (the desktop
// sidebar on mobile) have no box, and content behind a modal is marked aria-hidden.
function findVisibleTarget(selector: string): HTMLElement | null {
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    const rect = element.getBoundingClientRect();
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      !element.closest('[aria-hidden="true"]') &&
      getComputedStyle(element).visibility !== 'hidden'
    ) {
      return element;
    }
  }
  return null;
}

function isInViewport({ top, left, bottom, right }: DOMRect): boolean {
  return top >= 0 && left >= 0 && bottom <= window.innerHeight && right <= window.innerWidth;
}

// Where the highlighted element is, kept current while the page scrolls, resizes or
// reflows (panels grow as their data loads). Null means no highlight.
function useTargetRect(selector: string | undefined): Rect | null {
  // Tagged with its selector so a step never shows the previous step's highlight.
  const [measured, setMeasured] = useState<{ selector: string; rect: Rect | null } | null>(null);
  // Bumped when a target that was missing appears, so the effect below measures it.
  const [appeared, setAppeared] = useState(0);

  useLayoutEffect(() => {
    const element = selector ? findVisibleTarget(selector) : null;
    if (!selector) return undefined;
    if (!element) {
      const frame = requestAnimationFrame(() => setMeasured({ selector, rect: null }));
      // The card stays centred meanwhile; watch the page for a bounded time in case the
      // target is rendered late, and highlight it as soon as it shows up.
      let check = 0;
      const observer =
        typeof MutationObserver === 'undefined'
          ? null
          : new MutationObserver(() => {
              cancelAnimationFrame(check);
              check = requestAnimationFrame(() => {
                if (findVisibleTarget(selector)) setAppeared((n) => n + 1);
              });
            });
      observer?.observe(document.body, { childList: true, subtree: true, attributes: true });
      const stop = setTimeout(() => observer?.disconnect(), TARGET_WAIT_MS);
      return () => {
        cancelAnimationFrame(frame);
        cancelAnimationFrame(check);
        clearTimeout(stop);
        observer?.disconnect();
      };
    }
    if (!isInViewport(element.getBoundingClientRect())) {
      element.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { top, left, width, height } = element.getBoundingClientRect();
        setMeasured({ selector, rect: width > 0 && height > 0 ? { top, left, width, height } : null });
      });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    observer?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      observer?.disconnect();
    };
  }, [selector, appeared]);

  // Until the new step's target is measured, keep the previous highlight so the spotlight
  // glides from one area to the next instead of flashing to a full-screen dim.
  if (!selector) return null;
  return measured ? measured.rect : null;
}

// Beside the target when it fits (most targets live in the left sidebar), then below,
// above, to its left, and only as a last resort over it; always inside the window.
// Centred when nothing is highlighted.
export function placeCard(
  target: Rect | null,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const clamp = (value: number, max: number) =>
    Math.min(Math.max(VIEWPORT_MARGIN, value), Math.max(VIEWPORT_MARGIN, max));
  const maxLeft = viewport.width - card.width - VIEWPORT_MARGIN;
  const maxTop = viewport.height - card.height - VIEWPORT_MARGIN;
  if (!target) {
    return {
      top: clamp((viewport.height - card.height) / 2, maxTop),
      left: clamp((viewport.width - card.width) / 2, maxLeft),
    };
  }
  const right = target.left + target.width + CARD_GAP;
  if (right <= maxLeft) return { top: clamp(target.top, maxTop), left: right };
  const below = target.top + target.height + CARD_GAP;
  if (below <= maxTop) return { top: below, left: clamp(target.left, maxLeft) };
  const above = target.top - CARD_GAP - card.height;
  if (above >= VIEWPORT_MARGIN) return { top: above, left: clamp(target.left, maxLeft) };
  const left = target.left - CARD_GAP - card.width;
  if (left >= VIEWPORT_MARGIN) return { top: clamp(target.top, maxTop), left };
  return { top: clamp(maxTop, maxTop), left: clamp(target.left, maxLeft) };
}

/**
 * The highlight around a target, kept inside the window: a target at the edge, or
 * taller than the screen, is outlined where it is visible instead of running off-screen.
 * Null when no part of the target is on screen.
 */
export function spotlightRect(target: Rect, viewport: { width: number; height: number }): Rect | null {
  const top = Math.max(target.top - SPOTLIGHT_PADDING, SPOTLIGHT_INSET);
  const left = Math.max(target.left - SPOTLIGHT_PADDING, SPOTLIGHT_INSET);
  const bottom = Math.min(target.top + target.height + SPOTLIGHT_PADDING, viewport.height - SPOTLIGHT_INSET);
  const right = Math.min(target.left + target.width + SPOTLIGHT_PADDING, viewport.width - SPOTLIGHT_INSET);
  if (bottom <= top || right <= left) return null;
  return { top, left, width: right - left, height: bottom - top };
}

function TourOverlay({ open: { plan } }: { open: OpenTour }) {
  const t = useTranslations('shell.tour');
  const [index, setIndex] = useState(0);
  const [cardSize, setCardSize] = useState({ width: 400, height: 240 });
  // Measured before the first paint, with the card.
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });
  const cardRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  const step = plan.steps[index];
  const total = plan.steps.length;
  const isFirst = index === 0;
  const isLast = index === total - 1;
  const whatsNew = plan.mode === 'whats-new';
  const target = useTargetRect(step.target);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return undefined;
    const measure = () => {
      setCardSize({ width: card.offsetWidth, height: card.offsetHeight });
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(card);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, []);

  // Keyboard users land on the main action of every step.
  useEffect(() => {
    primaryRef.current?.focus();
  }, [index]);

  // Escape skips wherever the focus is, and focus that leaves the card (a closing drawer
  // handing it back to its trigger) returns to the main action.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') closeTour('skipped');
    };
    const onFocusIn = (event: FocusEvent) => {
      if (cardRef.current && !cardRef.current.contains(event.target as Node)) primaryRef.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  // Keep Tab inside the card while the page behind it is blocked.
  const trapFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !cardRef.current) return;
    const focusable = Array.from(cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const progress = whatsNew
    ? total > 1
      ? t('whatsNewCount', { current: index + 1, total })
      : t('whatsNew')
    : t('progress', { current: index + 1, total });
  const primaryLabel = isLast ? (whatsNew ? t('gotIt') : t('finish')) : isFirst && !whatsNew ? t('start') : t('next');
  const position = placeCard(target, cardSize, viewport);
  const spotlight = target ? spotlightRect(target, viewport) : null;
  const messageKey = stepMessageKey(step);

  return (
    <div>
      {/* Blocks the page so the tour is not left behind by a stray click. */}
      <div className="fixed inset-0 z-[5000]" />
      {/* One spotlight for the whole tour: it moves between targets and shrinks to the
          centre (a plain dim) on steps without one, or whose target is off screen, so every
          change is a single glide. It is clamped to the window so it never runs off-screen. */}
      <div
        data-testid={spotlight ? 'tour-spotlight' : undefined}
        className="fixed z-[5000] rounded-xl pointer-events-none shadow-tour-spotlight transition-[top,left,width,height] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
        style={spotlight ?? { top: viewport.height / 2, left: viewport.width / 2, width: 0, height: 0 }}
      />
      <div
        ref={cardRef}
        className="fixed z-[5001] box-border flex w-[min(400px,calc(100vw-24px))] max-h-[calc(100vh-24px)] flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-lg transition-[top,left] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        style={position}
        onKeyDown={trapFocus}
      >
        <div className="flex items-center gap-3">
          <p className="flex-1 text-xs text-muted-foreground">{progress}</p>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => closeTour('skipped')}
            aria-label={t('close')}
            className="-mr-2 text-muted-foreground"
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        {/* Each step's content fades in, so Next/Back reads as one moving card. */}
        <m.div
          key={step.id}
          className="flex flex-col gap-3"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.08, ease: [0.32, 0.72, 0, 1] }}
        >
          <h2 id={titleId} className="font-display text-base font-bold text-foreground">
            {t(`steps.${messageKey}.title`)}
          </h2>
          <p id={bodyId} className="text-sm leading-relaxed text-muted-foreground">
            {t(`steps.${messageKey}.body`)}
          </p>
          {isLast && !whatsNew && <p className="text-xs text-muted-foreground">{t('replayHint')}</p>}
        </m.div>
        {/* The step actions stay together on the right when a narrow card wraps the row. */}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {!plan.manual && !isLast && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => closeTour('dont-show-again')}
              className="-ml-3 text-muted-foreground"
            >
              {t('dontShowAgain')}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            {!isLast && (
              <Button variant="ghost" size="sm" onClick={() => closeTour('skipped')} className="text-muted-foreground">
                {t('skip')}
              </Button>
            )}
            {!isFirst && (
              <Button variant="outline" size="sm" onClick={() => setIndex((i) => i - 1)}>
                {t('back')}
              </Button>
            )}
            <Button
              ref={primaryRef}
              size="sm"
              onClick={() => (isLast ? closeTour('finished') : setIndex((i) => i + 1))}
            >
              {primaryLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
