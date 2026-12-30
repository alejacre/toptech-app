'use client';

import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

interface MenuToggleProps {
  isOpen: boolean;
  toggle: () => void;
  /** id of the menu this button opens. */
  controls: string;
}

export default function MenuToggle({ isOpen, toggle, controls }: MenuToggleProps) {
  const t = useTranslations('common.aria');
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      onClick={toggle}
      aria-label={isOpen ? t('closeMenu') : t('openMenu')}
      aria-expanded={isOpen}
      aria-controls={controls}
      aria-haspopup="dialog"
    >
      <div className="w-5 h-4 relative">
        <m.span
          className="absolute left-0 w-full h-0.5 bg-foreground rounded-full"
          animate={isOpen ? { rotate: 45, y: 7 } : { rotate: 0, y: 0 }}
          transition={{ duration: 0.2 }}
        />
        <m.span
          className="absolute left-0 top-1/2 -translate-y-1/2 w-full h-0.5 bg-foreground rounded-full"
          animate={isOpen ? { opacity: 0 } : { opacity: 1 }}
          transition={{ duration: 0.2 }}
        />
        <m.span
          className="absolute left-0 bottom-0 w-full h-0.5 bg-foreground rounded-full"
          animate={isOpen ? { rotate: -45, y: -7 } : { rotate: 0, y: 0 }}
          transition={{ duration: 0.2 }}
        />
      </div>
    </Button>
  );
}
