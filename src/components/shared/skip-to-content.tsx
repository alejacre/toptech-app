'use client';

import { useTranslations } from 'next-intl';

export const MAIN_CONTENT_ID = 'main-content';

/**
 * Keyboard-only shortcut rendered as the first focusable element of a layout.
 * Visually hidden until focused; jumps straight to the `<main>` landmark.
 */
export function SkipToContent(): React.ReactElement {
  const t = useTranslations('common.aria');

  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-accent-foreground focus:outline-none focus:ring-2 focus:ring-accent/40"
    >
      {t('skipToContent')}
    </a>
  );
}
