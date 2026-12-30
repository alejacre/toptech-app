'use client';

import { useTranslations } from 'next-intl';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SaveState } from '../_hooks/use-document-autosave';

/** Autosave state next to the document actions, with a retry when a save failed. */
export function SaveStatus({
  state,
  onRetry,
  className,
}: {
  state: SaveState;
  onRetry?: () => void;
  className?: string;
}) {
  const t = useTranslations('tools.resumeBuilder.editor');
  const copy: Record<SaveState, { icon: React.ReactNode; text: string; tone: string }> = {
    idle: { icon: <Check className="size-3.5" />, text: t('saved'), tone: 'text-muted-foreground' },
    saved: { icon: <Check className="size-3.5" />, text: t('saved'), tone: 'text-success' },
    dirty: { icon: null, text: t('unsaved'), tone: 'text-muted-foreground' },
    saving: { icon: <Loader2 className="size-3.5 animate-spin" />, text: t('saving'), tone: 'text-muted-foreground' },
    error: { icon: <AlertCircle className="size-3.5" />, text: t('saveFailed'), tone: 'text-destructive' },
  };
  const current = copy[state];
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex min-w-0 items-center gap-1.5 text-xs', current.tone, className)}
    >
      {current.icon}
      <span className="truncate">{current.text}</span>
      {state === 'error' && onRetry && (
        <button type="button" onClick={onRetry} className="underline underline-offset-2">
          {t('retry')}
        </button>
      )}
    </div>
  );
}
