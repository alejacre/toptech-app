'use client';

import { useState, type ReactNode } from 'react';
import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { historyCopyKey } from './past-sessions';

interface HistorySheetButtonProps {
  /** The saved results (`PastSessions`); nothing when there are none. */
  sidebarContent?: ReactNode;
  /** The tool whose history this is; picks the panel's title and empty copy. */
  featureKey: FeatureKey;
}

export function HistorySheetButton({ sidebarContent, featureKey }: HistorySheetButtonProps) {
  const [open, setOpen] = useState(false);
  const t = useTranslations('tools.common.pastSessions');

  return (
    <>
      {/* Sits under the tool title; the bottom-right corner belongs
          to the assistant. */}
      <Button
        variant="ghost"
        size="sm"
        className="mt-2 gap-2 text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(true)}
      >
        <Clock aria-hidden="true" />
        <span className="text-sm">{t('button')}</span>
      </Button>

      {/* Slide-out panel — Radix Sheet provides dialog role, focus trap/restore,
          Escape-to-close, and body scroll lock for free. */}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-3/4 p-0 sm:max-w-sm flex flex-col">
          <SheetHeader className="px-5 pt-5 pb-4 text-left">
            <SheetTitle className="font-display font-bold text-base text-foreground">
              {t(historyCopyKey(featureKey, 'title'))}
            </SheetTitle>
          </SheetHeader>

          {sidebarContent ? (
            // Closes the drawer when a session link inside is activated (click or keyboard).
            <div className="flex-1 overflow-y-auto scrollbar-hide" onClickCapture={() => setOpen(false)}>
              {sidebarContent}
            </div>
          ) : (
            <p className="px-5 text-sm text-muted-foreground">{t(historyCopyKey(featureKey, 'empty'))}</p>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
