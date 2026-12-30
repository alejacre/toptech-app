'use client';

import { useTranslations } from 'next-intl';
import { Check, Crown, Loader2, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { FeatureJobError } from '@/components/shared/feature-job-error';
import { isDiffReadable, wordDiff } from '@/lib/resume/word-diff';
import { isListTarget, splitListText } from '@/lib/resume/document-paths';
import { cn } from '@/lib/utils';
import type { ResumeAssistOutput } from '@/lib/ai/utils/validate-resume-assist';
import type { AssistPhase, AssistRequest } from '../_hooks/use-resume-assist';

interface ProposalPanelProps {
  request: AssistRequest | null;
  phase: AssistPhase;
  error: string | null;
  proposals: ResumeAssistOutput['proposals'];
  onAccept: (text: string) => void;
  onRetry: () => void;
  onClose: () => void;
  assistsRemaining: number | null | undefined;
}

/** A whole-list proposal (all the achievements of one role) reads best as the list it will become. */
function Lines({ text }: { text: string }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-foreground">
      {splitListText(text).map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

function Diff({ before, after, rewrittenLabel }: { before: string; after: string; rewrittenLabel: string }) {
  const ops = wordDiff(before, after);
  // A reorder or full rewrite strikes and re-inserts almost every word: show
  // the proposal clean and say it is a rewrite, instead of an unreadable diff.
  if (!isDiffReadable(ops)) {
    return (
      <div className="space-y-1">
        <p className="text-sm leading-relaxed text-foreground">{after}</p>
        <p className="text-xs text-muted-foreground">{rewrittenLabel}</p>
      </div>
    );
  }
  return (
    <p className="text-sm leading-relaxed text-foreground">
      {ops.map((op, i) =>
        op.type === 'equal' ? (
          <span key={i}>{op.text}</span>
        ) : op.type === 'insert' ? (
          <ins key={i} className="rounded-md bg-success/15 px-0.5 no-underline text-foreground">
            {op.text}
          </ins>
        ) : (
          <del key={i} className="rounded-md bg-destructive/10 px-0.5 text-muted-foreground">
            {op.text}
          </del>
        ),
      )}
    </p>
  );
}

/**
 * Accept-or-reject surface for one assist. Accepting writes the proposal into
 * the document; rejecting writes nothing. The assist was charged when the job
 * completed, whichever the user picks, so the panel says so up front.
 */
export function ProposalPanel({
  request,
  phase,
  error,
  proposals,
  onAccept,
  onRetry,
  onClose,
  assistsRemaining,
}: ProposalPanelProps) {
  const t = useTranslations('tools.resumeBuilder.assist');
  const tFeatureNames = useTranslations('errors.featureNames');
  const open = request !== null && phase !== 'idle';
  const asList = request ? isListTarget(request.target) : false;

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto scrollbar-hide sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t('title')}</SheetTitle>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </SheetHeader>

        {request && (
          <div className="rounded-lg bg-muted p-3">
            <p className="mb-1 text-xs text-muted-foreground">{t('current')}</p>
            {asList && request.currentText ? (
              <Lines text={request.currentText} />
            ) : (
              <p className="text-sm text-foreground">{request.currentText || t('emptyText')}</p>
            )}
          </div>
        )}

        {(phase === 'requesting' || phase === 'running') && (
          <div role="status" aria-live="polite" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-accent-link" />
            {t('thinking')}
          </div>
        )}

        {phase === 'error' && error && (
          <FeatureJobError message={error} onRetry={onRetry} reportFeatureName={tFeatureNames('resumeBuilder')} />
        )}

        {phase === 'ready' && request && (
          <ol className="space-y-3">
            {proposals.map((proposal, index) => (
              <li key={index} className="space-y-2 rounded-lg border border-border bg-card p-3">
                {asList ? (
                  <Lines text={proposal.text} />
                ) : request.currentText ? (
                  <Diff before={request.currentText} after={proposal.text} rewrittenLabel={t('rewritten')} />
                ) : (
                  <p className="text-sm leading-relaxed text-foreground">{proposal.text}</p>
                )}
                {proposal.rationale && <p className="text-xs text-muted-foreground">{proposal.rationale}</p>}
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant={proposals.length > 1 ? 'outline' : 'default'}
                    size="sm"
                    onClick={() => onAccept(proposal.text)}
                    className="gap-1.5"
                  >
                    <Check className="size-3.5" />
                    {t('accept')}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}

        {phase === 'ready' && (
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} className="gap-1.5 text-muted-foreground">
              <X className="size-3.5" />
              {t('rejectAll')}
            </Button>
            {assistsRemaining === 0 ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/pricing">
                  <Crown className="size-3.5 mr-1.5" />
                  {t('upgrade')}
                </Link>
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                {t('tryAgain')}
              </Button>
            )}
          </div>
        )}

        <p className={cn('text-xs text-muted-foreground', phase === 'ready' && 'sr-only')}>{t('costNote')}</p>
      </SheetContent>
    </Sheet>
  );
}
