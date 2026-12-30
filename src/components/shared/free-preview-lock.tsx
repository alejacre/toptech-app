'use client';

import { useEffect, useRef } from 'react';
import { Crown, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconCircle } from '@/components/shared/icon-circle';
import { Link } from '@/i18n/navigation';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { cn } from '@/lib/utils';

/** Analytics key of the tool whose free preview is shown. */
type PreviewFeature = 'cv' | 'linkedin' | 'interview';

function usePreviewTracking(feature: PreviewFeature, track: boolean) {
  const send = useJobSearchEvents();
  const tracked = useRef(false);
  useEffect(() => {
    if (!track || tracked.current) return;
    tracked.current = true;
    send('paywall_viewed', { surface: 'free_preview', feature });
  }, [send, feature, track]);
  return () => send('upgrade_started', { surface: 'free_preview', feature });
}

interface FreePreviewUpsellProps {
  feature: PreviewFeature;
  title: string;
  body: string;
  cta: string;
  className?: string;
}

/**
 * What the free plan left out of this result and how to get it: the same
 * crown-and-"Ver planes" card as the tool paywall (EntitlementGate), laid out
 * as a row next to the result so the visible part stays the focus. Records one
 * `paywall_viewed` per mount.
 */
export function FreePreviewUpsell({ feature, title, body, cta, className }: FreePreviewUpsellProps) {
  const onUpgrade = usePreviewTracking(feature, true);
  return (
    <section
      aria-label={title}
      className={cn(
        'flex flex-col gap-4 rounded-lg border border-accent/30 bg-accent/5 p-5 sm:flex-row sm:items-center sm:gap-5 md:p-6',
        className,
      )}
    >
      <IconCircle icon={Crown} size="sm" />
      <div className="min-w-0 flex-1">
        <h3 className="font-display text-base font-bold text-foreground text-balance">{title}</h3>
        <p className="mt-1 text-sm text-muted-foreground text-pretty">{body}</p>
      </div>
      <Button asChild variant="outline" size="lg" className="w-full sm:w-auto">
        <Link href="/pricing" onClick={onUpgrade}>
          {cta}
        </Link>
      </Button>
    </section>
  );
}

interface LockedSlotProps {
  feature: PreviewFeature;
  label: string;
  /** Omit in a list of locked parts that already sits under one upsell. */
  cta?: string;
}

/**
 * Stands where a locked part of the result would be. Holds no hidden text: the
 * server never sent it, so there is nothing to blur.
 */
export function LockedSlot({ feature, label, cta }: LockedSlotProps) {
  const onUpgrade = usePreviewTracking(feature, false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Lock className="size-3.5 shrink-0" aria-hidden="true" />
        {label}
      </span>
      {cta && (
        <Link
          href="/pricing"
          onClick={onUpgrade}
          className="text-sm font-bold text-accent-link underline-offset-4 hover:underline"
        >
          {cta}
        </Link>
      )}
    </div>
  );
}
