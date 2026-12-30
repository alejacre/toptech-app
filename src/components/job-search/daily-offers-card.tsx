'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ArrowRight, Check, ExternalLink, X } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { getAvatarColor } from '@/components/shared/company-logo';
import { cn } from '@/lib/utils';
import { isDailyOffersUiEnabled } from '@/lib/job-search/daily-offers-flag';

type Today = Extract<NonNullable<FunctionReturnType<typeof api.dailyOffers.listToday>>, { enabled: true }>;
type Offer = Today['offers'][number];
type Reason = NonNullable<Offer['discardReason']>;

const REASONS: Reason[] = ['role', 'seniority', 'location', 'company', 'other'];
const MAX_KEYWORDS = 3;
/** One width for every action, so the column lines up row after row. */
const ACTION = 'min-h-11 w-full justify-center gap-1.5 sm:min-h-8 sm:w-28';

/**
 * "Ofertas del día": up to five ads from employers' public job boards that
 * match the user's target roles. Each one is decided on its own: "Me interesa"
 * saves it to Candidaturas (nothing is sent), "Descartar" asks why so the next
 * days improve. The user applies on the employer's page. On the home
 * (`variant="summary"`) only the next undecided offer shows, with a link to
 * /job-search/offers, which lists all of them (`variant="full"`). Laid out
 * like the applications: title, initials avatar, one row per offer and the actions in a fixed column. Hidden while either gate is off (the
 * frontend flag, lib/job-search/daily-offers-flag.ts, or the Convex one).
 */
export function DailyOffersCard({
  uiEnabled = isDailyOffersUiEnabled(),
  variant = 'full',
}: {
  uiEnabled?: boolean;
  variant?: 'summary' | 'full';
}) {
  const t = useTranslations('jobSearch.dailyOffers');
  const today = useQuery(api.dailyOffers.listToday, uiEnabled ? {} : 'skip');
  if (!uiEnabled || !today?.enabled) return null;
  const decided = today.offers.filter((offer) => offer.status !== 'proposed').length;
  const summary = variant === 'summary';
  // The full list is the page's own content, so its title is the page's.
  const Heading = summary ? 'h2' : 'h1';

  return (
    <section
      aria-labelledby="daily-offers-title"
      className={cn('rounded-lg border border-border bg-card', summary ? 'p-4' : 'p-5')}
    >
      <div className="flex items-center justify-between gap-3">
        <Heading
          id="daily-offers-title"
          className={cn('text-foreground', summary ? 'text-sm font-bold' : 'font-display text-lg font-extrabold')}
        >
          {t('title')}
        </Heading>
        {today.offers.length > 0 && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {t('decided', { done: decided, total: today.offers.length })}
          </span>
        )}
      </div>
      {!summary && <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>}
      <DailyOffersBody today={today} summary={summary} />
    </section>
  );
}

function DailyOffersBody({ today, summary }: { today: Today; summary: boolean }) {
  const t = useTranslations('jobSearch.dailyOffers');
  if (!today.hasTargetRoles) {
    return (
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-foreground">{t('noRoles')}</p>
        <Button asChild variant="outline" size="sm" className="min-h-11 shrink-0 gap-1.5 sm:min-h-8">
          <Link href="/self-mapping">
            {t('noRolesCta')}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    );
  }
  if (today.offers.length === 0) {
    return <p className="mt-3 text-sm text-muted-foreground">{today.day ? t('noneToday') : t('firstTomorrow')}</p>;
  }
  if (summary) return <DailyOffersSummary offers={today.offers} />;
  return (
    <ul className="mt-2 divide-y divide-border">
      {today.offers.map((offer) => (
        <OfferRow key={offer._id} offer={offer} />
      ))}
    </ul>
  );
}

/**
 * The home shows one offer at a time. The one just decided stays, with its
 * result, until the user asks for the next one: otherwise the next offer's
 * buttons would appear under the finger and a second tap would decide it too.
 */
function DailyOffersSummary({ offers }: { offers: Offer[] }) {
  const t = useTranslations('jobSearch.dailyOffers');
  const [heldId, setHeldId] = useState<Offer['_id'] | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const held = heldId ? offers.find((offer) => offer._id === heldId) : undefined;
  const shown = held ?? offers.find((offer) => offer.status === 'proposed');
  const result = held && held.status !== 'proposed' ? held.status : null;
  const hasNext = offers.some((offer) => offer.status === 'proposed' && offer._id !== heldId);
  // After "Siguiente oferta" the button is gone, so focus moves to the offer shown next.
  const nextRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);

  useEffect(() => {
    if (result) statusRef.current?.focus();
  }, [result]);

  useEffect(() => {
    if (heldId !== null || !focusNext.current) return;
    focusNext.current = false;
    nextRef.current?.focus();
  }, [heldId]);

  return (
    <>
      <div ref={nextRef} tabIndex={-1} className="outline-none">
        {shown ? (
          <ul className="mt-1">
            <OfferRow key={shown._id} offer={shown} onDecide={() => setHeldId(shown._id)} />
          </ul>
        ) : (
          <p className="py-3 text-sm text-muted-foreground">{t('allDecided')}</p>
        )}
      </div>
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className={cn('text-sm text-foreground outline-none', !result && 'sr-only')}
      >
        {result === 'approved' ? t('savedStatus') : result === 'discarded' ? t('discardedStatus') : null}
      </p>
      <div className="flex flex-wrap items-center gap-x-4">
        {result && hasNext && (
          <Button
            variant="outline"
            size="sm"
            className="my-2 min-h-11 gap-1.5 sm:min-h-8"
            onClick={() => {
              focusNext.current = true;
              setHeldId(null);
            }}
          >
            {t('nextOffer')}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
        <Link
          href="/job-search/offers"
          className="inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent-link sm:min-h-8"
        >
          {t('viewAll', { count: offers.length })}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}

function OfferRow({ offer, onDecide }: { offer: Offer; onDecide?: () => void }) {
  const t = useTranslations('jobSearch.dailyOffers');
  const decide = useMutation(api.dailyOffers.decide);
  const [askingWhy, setAskingWhy] = useState(false);
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle');
  const meta = [offer.company, offer.location, offer.workMode && t(`workMode.${offer.workMode}`)].filter(Boolean);
  const keywords = offer.matchedKeywords.slice(0, MAX_KEYWORDS).join(', ');

  async function submit(args: { decision: 'approve' } | { decision: 'discard'; reason: Reason }) {
    onDecide?.();
    setState('saving');
    try {
      await decide({ pickId: offer._id, ...args });
      setState('idle');
      setAskingWhy(false);
    } catch {
      setState('error');
    }
  }

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full text-xs font-bold',
          getAvatarColor(offer.company),
        )}
        aria-hidden="true"
      >
        {offer.company.trim().slice(0, 2).toUpperCase()}
      </span>

      <div className="min-w-0">
        <p className="line-clamp-2 text-sm font-bold text-foreground sm:line-clamp-1" title={offer.title}>
          {offer.title}
        </p>
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {meta.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
        <p className="mt-1 text-xs text-foreground">
          {keywords
            ? t('matchesKeywords', { role: offer.matchedRole, keywords })
            : t('matches', { role: offer.matchedRole })}
        </p>
      </div>

      <div className="col-span-2 grid grid-cols-3 gap-2 sm:col-span-1 sm:flex sm:items-center">
        <Button asChild variant="outline" size="sm" className={ACTION}>
          <a href={offer.applyUrl} target="_blank" rel="noopener noreferrer">
            {t('viewOffer')}
            <span className="sr-only">{t('newTab')}</span>
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
        {offer.status === 'proposed' ? (
          <>
            <Button
              variant="outline"
              size="sm"
              className={ACTION}
              disabled={state === 'saving' || askingWhy}
              onClick={() => void submit({ decision: 'approve' })}
            >
              {t('approve')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={ACTION}
              disabled={state === 'saving'}
              aria-expanded={askingWhy}
              onClick={() => setAskingWhy((open) => !open)}
            >
              {t('discard')}
            </Button>
          </>
        ) : offer.status === 'approved' && offer.jobApplicationId ? (
          <Link
            href={`/applications/${offer.jobApplicationId}`}
            className="col-span-2 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-success/10 px-3 text-xs font-bold text-success sm:min-h-8 sm:w-58"
          >
            <Check className="size-3.5" aria-hidden="true" />
            {t('savedLink')}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : (
          <span className="col-span-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-muted px-3 text-xs font-bold text-muted-foreground sm:min-h-8 sm:w-58">
            {t('discarded')}
          </span>
        )}
      </div>

      {offer.status === 'proposed' && askingWhy && (
        <div className="col-span-2 sm:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <p id={`why-${offer._id}`} className="text-xs font-bold text-foreground">
              {t('why')}
            </p>
            <button
              type="button"
              aria-label={t('cancel')}
              onClick={() => setAskingWhy(false)}
              className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary max-md:size-11"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div role="group" aria-labelledby={`why-${offer._id}`} className="mt-2 flex flex-wrap gap-1.5">
            {REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                disabled={state === 'saving'}
                onClick={() => void submit({ decision: 'discard', reason })}
                className="rounded-full border border-border bg-card px-3 py-1 text-xs hover:border-accent hover:bg-accent/10 disabled:opacity-50 max-md:min-h-11"
              >
                {t(`reasons.${reason}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      {state === 'error' && (
        <p role="alert" className="col-span-2 text-sm text-destructive sm:col-span-3">
          {t('error')}
        </p>
      )}
    </li>
  );
}
