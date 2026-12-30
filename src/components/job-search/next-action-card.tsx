'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';

type NextAction = NonNullable<typeof api.jobSearch.getNextAction._returnType>;

/** Body copy variant: CV Roast mentions the saved Mi CV, Mi CV the roast score when there is one. */
function bodyKey(action: NextAction): string {
  if (action.kind === 'cvRoast' && action.href.includes('source=saved')) return 'cvRoast.bodySaved';
  if (action.kind === 'tailorCv' && action.params.score !== undefined) return 'tailorCv.bodyScore';
  return `${action.kind}.body`;
}

function NextActionCardView({
  action,
  onClick,
  onDismiss,
  dismissing = false,
  dismissError,
}: {
  action: NextAction;
  onClick?: () => void;
  onDismiss?: () => void;
  dismissing?: boolean;
  dismissError?: string | null;
}) {
  const t = useTranslations('jobSearch.nextAction');
  const values = {
    company: action.job?.company ?? '',
    role: action.job?.role ?? '',
    score: action.params.score ?? 0,
    days: action.params.days ?? 0,
  };
  // The fallback never goes away for good, so it has no "Ya lo hice".
  const dismissible = action.kind !== 'anotherApplication' && onDismiss;

  return (
    <section
      aria-labelledby="next-action-title"
      data-recommendation="canonical"
      data-action={action.kind}
      className="rounded-lg border border-accent/30 bg-accent/5 p-5 sm:p-6"
    >
      <h2 id="next-action-title" className="font-display text-lg font-extrabold text-foreground sm:text-xl">
        {t(`${action.kind}.title`, values)}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t(bodyKey(action), values)}</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button asChild className="gap-2">
          <Link href={action.href} onClick={onClick}>
            {t(`${action.kind}.cta`)}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
        {dismissible && (
          <Button type="button" variant="outline" disabled={dismissing} onClick={onDismiss}>
            {t('done')}
          </Button>
        )}
        <span className="text-center text-xs text-muted-foreground sm:ml-1">
          {t('minutes', { minutes: action.minutes })}
        </span>
      </div>
      {dismissError && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {dismissError}
        </p>
      )}
    </section>
  );
}

/**
 * "Tu siguiente paso": one next-best action computed on the server
 * (`jobSearch.getNextAction`) with a link to the exact tool and context.
 */
export function NextActionCard() {
  const action = useQuery(api.jobSearch.getNextAction);
  const dismiss = useMutation(api.jobSearch.dismissNextAction);
  const track = useJobSearchEvents();
  const tErrors = useTranslations('errors.api');
  const [dismissing, setDismissing] = useState(false);
  const [dismissFailed, setDismissFailed] = useState(false);
  const shownKey = useRef<string | null>(null);

  useEffect(() => {
    if (!action || shownKey.current === action.key) return;
    shownKey.current = action.key;
    track('next_action_shown', { kind: action.kind });
  }, [action, track]);

  if (action === undefined) {
    return <div className="h-40 animate-pulse rounded-lg border border-border bg-card" aria-hidden="true" />;
  }
  if (action === null) return null;

  return (
    <NextActionCardView
      action={action}
      dismissing={dismissing}
      dismissError={dismissFailed ? tErrors('generic') : null}
      onClick={() => track('next_action_clicked', { kind: action.kind })}
      onDismiss={() => {
        setDismissing(true);
        setDismissFailed(false);
        dismiss({ key: action.key })
          // The server records next_action_completed; PostHog gets it here.
          .then(() => track('next_action_completed', { kind: action.kind, source: 'dismiss' }, { persist: false }))
          .catch(() => setDismissFailed(true))
          .finally(() => setDismissing(false));
      }}
    />
  );
}
