'use client';

import { useState, useEffect } from 'react';
import { Link } from '@/i18n/navigation';
import { ArrowRight } from 'lucide-react';
import { m, AnimatePresence } from 'framer-motion';
import { staggerItem } from '@/lib/constants/animations';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { useOverlayTurn } from '@/lib/first-visit-overlays';
import { LANDING_VERSION } from './constants';

/** Past this scroll offset the hero CTA is out of view on every viewport. */
const SHOW_AFTER_SCROLL_Y = 600;

export function FloatingCta(): React.ReactNode {
  const t = useTranslations('landing.hero');
  const [visible, setVisible] = useState(false);
  // Waits for the cookie banner, so both never share the bottom slot.
  const myTurn = useOverlayTurn('toast');
  const { captureCta } = usePostHogCapture();

  useEffect(() => {
    let frame: number | null = null;
    const onScroll = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        // Hide once the footer enters the viewport so the CTA never covers it.
        const footerTop = document.querySelector('footer')?.getBoundingClientRect().top ?? Infinity;
        setVisible(window.scrollY > SHOW_AFTER_SCROLL_Y && footerTop > window.innerHeight);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <AnimatePresence>
      {visible && myTurn && (
        <m.div
          {...staggerItem}
          exit={{ opacity: 0, y: 20 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-x-0 bottom-0 z-50 flex items-center gap-3 border-t border-border bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-6 sm:bottom-6 sm:border-0 sm:bg-transparent sm:p-0"
        >
          <Button size="lg" className="min-h-11 flex-1 gap-2 shadow-lg sm:flex-none" asChild>
            <Link
              href={t('ctaHref')}
              onClick={() => captureCta('floating_cta', { cta_text: t('cta'), landing_version: LANDING_VERSION })}
            >
              {t('cta')}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          </Button>
        </m.div>
      )}
    </AnimatePresence>
  );
}
