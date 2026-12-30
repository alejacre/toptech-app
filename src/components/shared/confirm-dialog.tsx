'use client';

import { useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/shared/error-alert';
import { cn } from '@/lib/utils';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  onConfirm: () => void | Promise<unknown>;
  confirmLabel?: string;
  variant?: 'destructive' | 'default';
  /**
   * Wait for onConfirm and close only when it resolves; a rejection keeps the dialog open
   * so the caller can show `error` instead of the dialog closing as if it had worked.
   */
  keepOpenOnError?: boolean;
  /** Failure message shown inside the dialog. */
  error?: string | null;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
  confirmLabel,
  variant = 'destructive',
  keepOpenOnError = false,
  error,
}: ConfirmDialogProps) {
  const t = useTranslations('common.dialog');
  const displayConfirmLabel = confirmLabel ?? t('confirm');
  const [confirming, setConfirming] = useState(false);

  // While a kept-open action runs, Cancel, Escape and the backdrop cannot close the dialog,
  // so it never looks dismissed while the action may still fail.
  function handleOpenChange(nextOpen: boolean): void {
    if (!nextOpen && confirming) return;
    onOpenChange(nextOpen);
  }

  async function handleConfirm(): Promise<void> {
    if (!keepOpenOnError) {
      void onConfirm();
      onOpenChange(false);
      return;
    }
    setConfirming(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      // The caller reports the failure through `error`; the dialog stays open.
    } finally {
      setConfirming(false);
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            'data-[state=closed]:duration-200 data-[state=open]:duration-300',
          )}
        />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
            'w-[calc(100%-2rem)] max-w-sm bg-background border border-border rounded-lg p-6 shadow-lg',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
            'data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%]',
            'data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]',
            'data-[state=closed]:duration-200 data-[state=open]:duration-300',
          )}
        >
          <DialogPrimitive.Title className="font-display font-bold text-foreground mb-2">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-sm text-muted-foreground mb-6">
            {description}
          </DialogPrimitive.Description>
          {error && <ErrorAlert message={error} className="mb-6" />}
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={confirming}>
              {t('cancel')}
            </Button>
            <Button variant={variant} onClick={() => void handleConfirm()} disabled={confirming}>
              {displayConfirmLabel}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
