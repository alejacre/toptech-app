'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import type { Locale } from '@/i18n/routing';
import { api } from '../../../../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { DATA_CONTROLLER } from '@/lib/constants/legal';
import { getIntlLocale } from '@/lib/utils/locale';

type Step = 'idle' | 'confirm' | 'sending' | 'done' | 'error';

/**
 * "Desistir del contrato aquí" (TRLGDCU art. 106, Directive 2011/83/EU
 * art. 11a): shown during the 14 days of a paid Pro, (old) Elite or Follow-up
 * purchase. One confirm step, then the request is recorded and an
 * acknowledgement email goes out; the refund follows from the admin.
 */
export function WithdrawalCard() {
  const t = useTranslations('pages.profile');
  const locale = useLocale() as Locale;
  const withdrawal = useQuery(api.withdrawals.getMine, {});
  const [step, setStep] = useState<Step>('idle');
  const titleId = useId();
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Keyboard and screen reader users land on the question they must answer.
  useEffect(() => {
    if (step !== 'confirm') return;
    confirmHeading.current?.focus({ preventScroll: true });
    // Bring the whole step, buttons included, above the tab bar (its scroll margin).
    sectionRef.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' });
  }, [step]);

  if (!withdrawal) return null;

  const date = (ts: number) =>
    new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'long', timeZone: 'Europe/Madrid' }).format(ts);

  const confirm = async () => {
    setStep('sending');
    try {
      // The route records it in Convex and stops a Follow-up renewal in Stripe.
      const response = await fetch('/api/billing/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscriptionId: withdrawal.subscriptionId, locale }),
      });
      setStep(response.ok ? 'done' : 'error');
    } catch {
      setStep('error');
    }
  };

  return (
    // On phones the tab bar (and the assistant button above it) float over the page end:
    // leave room under the card and scroll its buttons clear of them.
    <section
      ref={sectionRef}
      aria-labelledby={titleId}
      className="mt-5 mb-[calc(5rem+env(safe-area-inset-bottom))] scroll-mb-[calc(6rem+env(safe-area-inset-bottom))] border-t border-border pt-5 lg:mb-0 lg:scroll-mb-0"
    >
      <h3 id={titleId} className="text-sm font-bold text-foreground">
        {t('billing.withdrawal.title')}
      </h3>

      {step === 'done' ? (
        <p role="status" className="mt-1 text-sm text-foreground">
          {t('billing.withdrawal.done')}
        </p>
      ) : withdrawal.request ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {t('billing.withdrawal.alreadyRequested', { date: date(withdrawal.request.requestedAt) })}
        </p>
      ) : step === 'confirm' || step === 'sending' || step === 'error' ? (
        <div className="mt-2 space-y-3">
          <h4 ref={confirmHeading} tabIndex={-1} className="text-sm font-bold text-foreground outline-none">
            {t('billing.withdrawal.confirmTitle')}
          </h4>
          <p className="text-sm text-muted-foreground">
            {/* A purchase from before coaching ended keeps its rule: 120 € off per session held. */}
            {withdrawal.sessionsHeld > 0
              ? t('billing.withdrawal.confirmBodyHeldSessions', { count: withdrawal.sessionsHeld })
              : t('billing.withdrawal.confirmBody')}
          </p>
          {step === 'error' && (
            <p role="alert" className="text-sm text-destructive">
              {t('billing.withdrawal.error', { email: DATA_CONTROLLER.contactEmail })}
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button variant="destructive" disabled={step === 'sending'} onClick={() => void confirm()}>
              {t('billing.withdrawal.confirmButton')}
            </Button>
            <Button variant="ghost" disabled={step === 'sending'} onClick={() => setStep('idle')}>
              {t('billing.withdrawal.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {t('billing.withdrawal.deadline', { date: date(withdrawal.deadline) })}
          </p>
          <Button variant="outline" onClick={() => setStep('confirm')}>
            {t('billing.withdrawal.button')}
          </Button>
        </div>
      )}
    </section>
  );
}
