'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { AlertTriangle, Undo2 } from 'lucide-react';
import { api } from '../../../../../convex/_generated/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { StatusPill } from '../../status-pill';
import { planTier } from '@/lib/constants/plans';
import { billingStatusValidator } from '../../../../../convex/lib/validators';
import { isLive } from '../../../../../convex/lib/billingHelpers';
import { isWithdrawalPlan, madridEndOfDay, suggestWithdrawalRefund } from '../../../../../convex/lib/withdrawal';

const SECTION_TITLE_CLASSES = 'font-display text-sm font-bold text-foreground';
const DAY_MS = 86_400_000;

/** A charge that did not go through; every other status reads as plain text. */
const PROBLEM_STATUSES = new Set<string>(['past_due', 'unpaid', 'incomplete']);

const STATUS_KEYS = new Set<string>(billingStatusValidator.members.map((member) => member.value));

/**
 * The last instant of the picked day in Madrid, as the MCP tool reads a bare
 * date (the withdrawal terms count Madrid days); NaN when it is not a date.
 * The server clamps it to its own clock.
 */
function endOfDay(value: string): number {
  try {
    return madridEndOfDay(value);
  } catch {
    return Number.NaN;
  }
}

const MADRID_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Whole days left after today until the end of `deadline` (14 on the purchase day, 0 on the last day). */
export function daysLeftUntil(deadline: number, now: number): number {
  return Math.max(0, Math.floor((deadline - now) / DAY_MS));
}

type Quote = NonNullable<ReturnType<typeof useQuery<typeof api.withdrawals.adminListForUser>>>['quotes'][number];

/** "283,33" in es/fr/it, "283.33" in en: what the admin types back. */
function centsToInput(cents: number, locale: string): string {
  const fixed = (cents / 100).toFixed(2);
  return locale === 'en' ? fixed : fixed.replace('.', ',');
}

/** Whole cents from "250", "250,5" or "250.50"; null when it is not an amount. */
function inputToCents(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

/** The Madrid calendar day of `ts` as the date input's value (YYYY-MM-DD). */
function dayInput(ts: number): string {
  return MADRID_DAY.format(new Date(ts));
}

/**
 * Refund step of a withdrawal: the suggested amount (editable: the price, minus
 * 120 € per session held by the notice) and, when the app recorded no request
 * (a notice by email), the date it arrived, which moves the suggestion.
 */
function RefundForm({
  quote,
  now,
  busy,
  onConfirm,
  onDismiss,
}: {
  quote: Quote;
  now: number;
  busy: boolean;
  onConfirm: (input: { amountCents: number; noticeAt?: number }) => void;
  onDismiss: () => void;
}) {
  const t = useTranslations('admin.users.detail.billing');
  const locale = useLocale();
  const amountId = useId();
  const noticeId = useId();
  const errorId = useId();
  const needsNotice = quote.noticeAt === null;
  const latestNotice = dayInput(Math.min(now, quote.withdrawalDeadline));
  const [notice, setNotice] = useState(latestNotice);
  // Null while the admin has not typed an amount: it follows the suggestion.
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const money = new Intl.NumberFormat(getIntlLocale(locale), {
    style: 'currency',
    currency: quote.currency.toUpperCase(),
  });
  const longDate = new Intl.DateTimeFormat(getIntlLocale(locale), { day: 'numeric', month: 'long' });

  const noticeAt = needsNotice ? endOfDay(notice) : undefined;
  const noticeValid = !needsNotice || (noticeAt !== undefined && !Number.isNaN(noticeAt));
  const asOf = noticeAt ?? quote.noticeAt ?? now;
  const { sessionsHeld: held, suggestedCents } = isWithdrawalPlan(quote.planCode)
    ? suggestWithdrawalRefund({
        planCode: quote.planCode,
        pricePaidCents: quote.pricePaidCents,
        sessionsHeld: quote.sessionDates.filter((at) => at <= asOf).length,
      })
    : { sessionsHeld: 0, suggestedCents: quote.pricePaidCents };
  const amount = typedAmount ?? centsToInput(suggestedCents, locale);
  const cents = inputToCents(amount);
  const amountValid = cents !== null && cents <= quote.pricePaidCents;

  const suggestionValues = {
    amount: money.format(suggestedCents / 100),
    paid: money.format(quote.pricePaidCents / 100),
    held,
    sessionPrice: money.format(quote.sessionPriceCents / 100),
  };

  return (
    <form
      className="space-y-2 rounded-md bg-muted/60 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (cents === null || !amountValid || !noticeValid) return;
        onConfirm({ amountCents: cents, ...(noticeAt !== undefined && { noticeAt }) });
      }}
    >
      {needsNotice && (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <label htmlFor={noticeId} className="text-xs font-bold text-foreground">
              {t('withdrawal.noticeAt')}
            </label>
            <InfoTip
              text={t('withdrawal.noticeHelp', { deadline: longDate.format(new Date(quote.withdrawalDeadline)) })}
            />
          </div>
          <Input
            id={noticeId}
            type="date"
            size="sm"
            value={notice}
            min={dayInput(quote.purchasedAt)}
            max={latestNotice}
            onChange={(event) => setNotice(event.target.value)}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {held > 0 ? t('withdrawal.suggestion', suggestionValues) : t('withdrawal.suggestionFull', suggestionValues)}
      </p>
      <div className="space-y-1">
        <label htmlFor={amountId} className="text-xs font-bold text-foreground">
          {t('withdrawal.amount')}
        </label>
        <Input
          id={amountId}
          size="sm"
          inputMode="decimal"
          value={amount}
          onChange={(event) => setTypedAmount(event.target.value)}
          aria-invalid={!amountValid || undefined}
          aria-describedby={amountValid ? undefined : errorId}
        />
        {!amountValid && (
          <p id={errorId} className="text-2xs text-destructive">
            {t('withdrawal.amountInvalid', { max: money.format(quote.pricePaidCents / 100) })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="xs" variant="destructive" disabled={busy || !amountValid || !noticeValid}>
          {busy ? t('canceling') : t('confirm')}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onDismiss}>
          {t('dismiss')}
        </Button>
      </div>
    </form>
  );
}

/** "Rechazar" a pending request: a confirm step with an optional note. */
function RejectForm({
  renewalNote,
  onReject,
  onDismiss,
}: {
  /** Follow-up: the withdrawal turned the renewal off, and rejecting does not turn it back on. */
  renewalNote: boolean;
  onReject: (note: string) => Promise<void>;
  onDismiss: () => void;
}) {
  const t = useTranslations('admin.users.detail.billing');
  const noteId = useId();
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');

  return (
    <form
      className="space-y-2 rounded-md bg-muted/60 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        setState('busy');
        void (async () => {
          try {
            await onReject(note.trim());
            onDismiss();
          } catch {
            setState('error');
          }
        })();
      }}
    >
      <p className="text-xs font-bold text-foreground">{t('withdrawal.rejectConfirm')}</p>
      {renewalNote && <p className="text-xs text-warning">{t('withdrawal.rejectRenewalNote')}</p>}
      <label htmlFor={noteId} className="text-xs text-muted-foreground">
        {t('withdrawal.rejectNote')}
      </label>
      <Textarea
        id={noteId}
        size="sm"
        rows={2}
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {state === 'error' && (
        <p role="alert" className="text-2xs text-destructive">
          {t('withdrawal.rejectFailed')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="xs" variant="destructive" disabled={state === 'busy'}>
          {t('withdrawal.reject')}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onDismiss}>
          {t('dismiss')}
        </Button>
      </div>
    </form>
  );
}

/** Admin user detail, "Suscripción": each purchase, its withdrawal and the refund. */
export function UserBillingSection({ userId }: { userId: Id<'users'> }) {
  const t = useTranslations('admin.users.detail.billing');
  const tBadges = useTranslations('admin.users.badges');
  const locale = useLocale();
  const diag = useQuery(api.admin.getUserBillingDiagnostics, { userId });
  const withdrawals = useQuery(api.withdrawals.adminListForUser, { userId });
  const reject = useMutation(api.withdrawals.adminReject);
  const [canceling, setCanceling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState<string | null>(null);
  // Read once when the section mounts; the deadlines are days long, so an
  // hour of drift inside an open modal does not matter.
  const [now] = useState(() => Date.now());

  if (!diag || !diag.found) return null;

  const subs = diag.billingSubscriptions ?? [];
  if (subs.length === 0) return null;

  const shortDate = new Intl.DateTimeFormat(getIntlLocale(locale), { day: 'numeric', month: 'short' });
  const requests = withdrawals?.requests ?? [];

  const handleCancel = async (subId: string, input: { amountCents: number; noticeAt?: number }) => {
    setCanceling(true);
    setCancelFailed(false);
    try {
      // Server route: refunds in Stripe, cancels the Stripe subscription, then revokes the plan.
      const response = await fetch('/api/admin/billing/cancel-with-refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscriptionId: subId, ...input }),
      });
      if (!response.ok) setCancelFailed(true);
    } catch {
      setCancelFailed(true);
    } finally {
      setCanceling(false);
      setConfirmCancel(null);
    }
  };

  return (
    <div className="px-5 pb-3">
      <h4 className={cn(SECTION_TITLE_CLASSES, 'mb-3')}>{t('title')}</h4>
      {cancelFailed && (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {t('cancelFailed')}
        </p>
      )}
      <div className="divide-y divide-border">
        {subs.map((sub) => {
          const tier = planTier(sub.planCode);
          const display = tier ? tBadges(`plan.${tier}`) : sub.planCode;
          const quote = withdrawals?.quotes.find((q) => q.subscriptionId === sub._id);
          // The live request (received or refunded) wins over an older rejected one.
          const own = requests.filter((r) => r.billingSubscriptionId === sub._id);
          const request = own.find((r) => r.status !== 'rejected') ?? own[0];
          // Refund and reject apply only while the server lists this plan as live (a quote);
          // on a canceled or expired plan only the request date shows.
          const pending = request?.status === 'received' && quote ? request : null;
          const canRefund = quote?.refundable ?? false;
          const daysLeft = quote ? daysLeftUntil(quote.withdrawalDeadline, now) : 0;
          // A plan past its end keeps its stored status, so whether it still grants access decides the label.
          const lapsed = (sub.status === 'active' || sub.status === 'trialing') && !isLive(sub, now);
          const status = lapsed ? 'expired' : sub.status;
          const statusLabel = STATUS_KEYS.has(status) ? t(`statusLabels.${status}`) : status;

          return (
            <div key={sub._id} className="space-y-1.5 py-3 first:pt-0">
              <div className="flex items-center justify-between">
                <span className="text-sm font-normal">{display}</span>
                <StatusPill tone={PROBLEM_STATUSES.has(sub.status) ? 'warning' : 'neutral'} size="xs">
                  {statusLabel}
                </StatusPill>
              </div>
              {sub.stripeSubscriptionId && (
                <p className="text-xs text-muted-foreground font-mono break-all">{sub.stripeSubscriptionId}</p>
              )}
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span>{t('created', { date: shortDate.format(new Date(sub._creationTime)) })}</span>
                {sub.currentPeriodEnd && (
                  <span>{t('until', { date: shortDate.format(new Date(sub.currentPeriodEnd)) })}</span>
                )}
              </div>
              {request && !pending && (
                <p className="text-xs text-muted-foreground">
                  {t(`withdrawal.status.${request.status}`, {
                    date: shortDate.format(new Date(request.resolvedAt ?? request.requestedAt)),
                  })}
                </p>
              )}
              {pending && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="flex items-center gap-1 text-xs font-bold text-warning">
                      <Undo2 className="size-3.5" />
                      {t('withdrawal.pending', {
                        date: shortDate.format(new Date(pending.requestedAt)),
                        refundBy: shortDate.format(new Date(pending.requestedAt + 14 * DAY_MS)),
                      })}
                    </p>
                    {confirmReject !== pending._id && (
                      <Button size="xs" variant="ghost" onClick={() => setConfirmReject(pending._id)}>
                        {t('withdrawal.reject')}
                      </Button>
                    )}
                  </div>
                  {pending.renewalStopFailed && (
                    <p role="alert" className="flex items-center gap-1 text-xs text-destructive">
                      <AlertTriangle className="size-3.5" />
                      {t('withdrawal.renewalStopFailed')}
                    </p>
                  )}
                  {confirmReject === pending._id && (
                    <RejectForm
                      renewalNote={!!sub.stripeSubscriptionId && !pending.renewalStopFailed}
                      onReject={async (note) => {
                        await reject({ requestId: pending._id, ...(note && { note }) });
                      }}
                      onDismiss={() => setConfirmReject(null)}
                    />
                  )}
                </div>
              )}
              {canRefund && quote && (
                <div className="pt-1">
                  {confirmCancel === sub._id ? (
                    <RefundForm
                      quote={quote}
                      now={now}
                      busy={canceling}
                      onConfirm={(input) => void handleCancel(sub._id, input)}
                      onDismiss={() => setConfirmCancel(null)}
                    />
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setConfirmCancel(sub._id)}
                        className="text-destructive border-destructive/30"
                      >
                        {t('cancelAndRefund')}
                      </Button>
                      {!request && now <= quote.withdrawalDeadline && (
                        <span className="flex items-center gap-1 text-2xs text-warning">
                          <AlertTriangle className="size-3" />
                          {t('daysLeft', { days: daysLeft })}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
