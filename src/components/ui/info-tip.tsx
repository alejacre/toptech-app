'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** Smallest distance in px between the bubble and the screen edge. */
const EDGE_GAP = 8;

interface InfoTipProps {
  /** The secondary explanation; keep what the person needs to act on the page itself. */
  text: string;
  className?: string;
}

/** Info icon that shows a secondary explanation on hover, focus or tap; Escape closes it. */
export function InfoTip({ text, className }: InfoTipProps): React.ReactElement {
  const t = useTranslations('common.aria');
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  // Whether the bubble was open before this press: a press may also hover or focus the button first.
  const openBeforePress = useRef(false);

  // A tap does not focus a button on iOS, so blur alone would leave the bubble open.
  // Escape is caught on the window: a sheet around the tip listens on the document and would close too.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  // Keeps the bubble inside the screen when the icon sits near an edge.
  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!open || !tip) return;
    tip.style.marginLeft = '0px';
    const { left, right } = tip.getBoundingClientRect();
    const overflowRight = right - (document.documentElement.clientWidth - EDGE_GAP);
    if (overflowRight > 0) tip.style.marginLeft = `${-overflowRight}px`;
    else if (left < EDGE_GAP) tip.style.marginLeft = `${EDGE_GAP - left}px`;
  }, [open]);

  return (
    <span
      ref={rootRef}
      className={cn('relative inline-flex', className)}
      onPointerEnter={(event) => event.pointerType === 'mouse' && setOpen(true)}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setOpen(false)}
    >
      <button
        type="button"
        aria-label={t('moreInfo')}
        aria-describedby={id}
        onPointerDown={(event) => {
          // A mouse already opened it on hover, so its click keeps it open.
          openBeforePress.current = event.pointerType !== 'mouse' && open;
        }}
        onClick={() => {
          setOpen(!openBeforePress.current);
          openBeforePress.current = false;
        }}
        onFocus={(event) => event.target.matches(':focus-visible') && setOpen(true)}
        onBlur={() => setOpen(false)}
        className="relative rounded-full text-muted-foreground transition-colors before:absolute before:-inset-3 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info className="size-4" aria-hidden="true" />
      </button>
      <span
        ref={tipRef}
        id={id}
        role="tooltip"
        className={cn(
          'absolute left-1/2 top-full z-50 mt-2 w-max max-w-56 -translate-x-1/2 rounded-md bg-foreground px-3 py-2 text-xs font-normal text-background',
          !open && 'hidden',
        )}
      >
        {text}
      </span>
    </span>
  );
}
