'use client';

import { ReactNode } from 'react';
import { m } from 'framer-motion';
import Loading from '@/components/loading';
import type { AiJobStatus } from '@/hooks/use-ai-job';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { fadeInUp } from '@/lib/constants/animations';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { HistorySheetButton } from './history-sheet-button';

interface FeaturePageShellProps {
  title: string;
  subtitle: string;
  hasResult: boolean;
  isLoading: boolean;
  /** Real persisted AI job state, forwarded to the loading view (ADR 0002). */
  jobStatus?: AiJobStatus | null;
  /** Server `createdAt` of the active AI job; drives the elapsed timer. */
  jobStartedAt?: number;
  featureKey: FeatureKey;
  formContent: ReactNode;
  resultContent: ReactNode;
  sidebarContent?: ReactNode;
  /** False for a tool that keeps its documents on the page and so has no history panel (Mi CV). */
  hasHistory?: boolean;
  /** Rendered between the header and form content (e.g. progress bar) */
  progressContent?: ReactNode;
}

/**
 * Layout of a tool page: header and history, then the loading view, the form
 * or the result. AI tool pages reach it through `ToolPage`.
 */
export function FeaturePageShell({
  title,
  subtitle,
  hasResult,
  isLoading,
  jobStatus,
  jobStartedAt,
  featureKey,
  formContent,
  resultContent,
  sidebarContent,
  hasHistory = true,
  progressContent,
}: FeaturePageShellProps) {
  const showsForm = !hasResult && !isLoading;
  // A guest has nothing saved, so the history entry would only open an empty panel.
  const { isAuthenticated } = useGuestFirstAuth();

  return (
    <div className="container mx-auto px-4 max-w-5xl py-4 md:py-8">
      {/* Header - only show when no results */}
      {!hasResult && (
        <div className="mb-6 md:mb-8">
          <div className="text-center">
            <h1 className="mb-2 font-display text-2xl font-extrabold tracking-tight text-foreground text-balance md:mb-3 md:text-[clamp(1.75rem,5vw,2.5rem)]">
              {title}
            </h1>
            <p className="text-base text-muted-foreground">{subtitle}</p>
            {showsForm && hasHistory && isAuthenticated && (
              <div className="flex flex-wrap items-center justify-center gap-1">
                <HistorySheetButton sidebarContent={sidebarContent} featureKey={featureKey} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Progress (between header and content) */}
      {showsForm && progressContent && <div>{progressContent}</div>}

      {/* Content area */}
      {hasResult ? (
        resultContent
      ) : isLoading ? (
        <Loading variant={featureKey} status={jobStatus} startedAt={jobStartedAt} />
      ) : (
        <m.div {...fadeInUp} className="pb-14 md:pb-0">
          <div className="space-y-4 md:space-y-6">{formContent}</div>
        </m.div>
      )}
    </div>
  );
}
