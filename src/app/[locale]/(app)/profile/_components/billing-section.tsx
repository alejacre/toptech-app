'use client';

import { useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { m } from 'framer-motion';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { AlertTriangle, CreditCard, ExternalLink, Loader2 } from 'lucide-react';
import type { Locale } from '@/i18n/routing';
import { api } from '../../../../../../convex/_generated/api';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import {
  BILLING_PRICES,
  DISPLAY_FEATURE_KEYS,
  MINUTE_METERED_FEATURES,
  PLAN_LIMITS_DISPLAY,
} from '@/lib/constants/billing';
import { fadeInDown, fadeInUp } from '@/lib/constants/animations';
import { formatEur } from '@/lib/utils/format-price';
import { cn } from '@/lib/utils';
import { getBillingState, planNameKey } from '../_lib/billing-state';
import { ProfileCardHeader } from './profile-card-header';
import { WithdrawalCard } from './withdrawal-card';

const PLAN_KEY_MAP: Record<string, keyof typeof PLAN_LIMITS_DISPLAY> = {
  elite_3m_500: 'elite',
  elite_6m_1500: 'elite',
  pro_monthly_4900: 'proMonthly',
  followup_monthly_1999: 'followup',
  pro_3m_150: 'pro',
};

function UsageList({
  remainingByFeature,
  limitByFeature,
  planCode,
  t,
}: {
  remainingByFeature: Record<string, number | null>;
  /** The limits the server enforces (admin overrides included); older backends omit it. */
  limitByFeature?: Record<string, number | null>;
  planCode: string;
  t: ReturnType<typeof useTranslations<'pages.profile'>>;
}) {
  const planKey = PLAN_KEY_MAP[planCode] ?? 'free';
  const limits = PLAN_LIMITS_DISPLAY[planKey];

  return (
    <section aria-labelledby="usage-title" className="mt-6">
      <h3 id="usage-title" className="text-sm font-bold text-foreground">
        {t('billing.usage.title')}
      </h3>
      <dl className="mt-1 divide-y divide-border">
        {DISPLAY_FEATURE_KEYS.map((key) => {
          const remaining = remainingByFeature[key];
          const serverLimit = limitByFeature?.[key];
          const planLimit = typeof serverLimit === 'number' ? serverLimit : limits[key];
          const label = t(`checkoutSuccess.features.${key}` as Parameters<typeof t>[0]);
          const isUnlimited = remaining === null || serverLimit === null;
          const left = Math.max(remaining ?? 0, 0);
          // A grant above the plan (or a plan the static table does not know) never shows more left than total.
          const total = Math.max(planLimit, left);
          const isIncluded = isUnlimited || total > 0;
          const isExhausted = isIncluded && !isUnlimited && left === 0;
          return (
            <div key={key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <dt className="text-foreground">{label}</dt>
              <dd
                className={cn(
                  'tabular-nums',
                  isExhausted ? 'font-bold text-destructive' : isIncluded ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {isUnlimited
                  ? t('billing.usage.unlimited')
                  : !isIncluded
                    ? t('billing.usage.notIncluded')
                    : t(MINUTE_METERED_FEATURES.has(key) ? 'billing.usage.minutes' : 'billing.usage.uses', {
                        remaining: left,
                        total,
                      })}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function CheckoutSuccessBanner({ t }: { t: ReturnType<typeof useTranslations<'pages.profile'>> }) {
  return (
    <m.div {...fadeInDown} className="mb-6 rounded-lg border border-success/30 bg-success/10 p-5">
      <h3 className="font-display font-bold text-foreground">{t('checkoutSuccess.title')}</h3>
      <p className="mt-1 text-sm text-foreground">{t('checkoutSuccess.subtitle')}</p>
      <p className="mt-2 text-xs text-muted-foreground">{t('checkoutSuccess.guarantee')}</p>
    </m.div>
  );
}

/** "Plan y facturación": plan, status, usage of each tool and the billing actions. */
export function BillingSection() {
  const t = useTranslations('pages.profile');
  const tPricing = useTranslations('pages.pricing');
  const locale = useLocale() as Locale;
  const { user } = useCurrentUser();
  const billingProfile = useQuery(api.billing.getMyBillingProfile, user ? {} : 'skip');
  const searchParams = useSearchParams();
  const { replace } = useRouter();
  const trackJobSearch = useJobSearchEvents();

  const [billingLoading, setBillingLoading] = useState<'idle' | 'checkout' | 'portal'>('idle');
  const [billingError, setBillingError] = useState<string | null>(null);
  const [showCheckoutSuccess, setShowCheckoutSuccess] = useState(false);

  // Returning from Stripe checkout: verify the session, then drop the query
  // params. `syncing` lasts exactly as long as those params are in the URL.
  const sessionId = searchParams.get('session_id');
  const syncing = searchParams.get('billing') === 'success' && sessionId !== null && !!user;

  useEffect(() => {
    if (!syncing || !sessionId) return;

    fetch('/api/billing/verify-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    })
      .then((res) => {
        if (res.ok) {
          setShowCheckoutSuccess(true);
        }
      })
      // Offline or a failed check only skips the banner; the Stripe webhook grants the plan.
      .catch(() => undefined)
      .finally(() => {
        replace(`/${locale}/profile/plan`, { scroll: false });
      });
  }, [syncing, sessionId, locale, replace]);

  useEffect(() => {
    if (!showCheckoutSuccess) return;
    const timer = setTimeout(() => setShowCheckoutSuccess(false), 15000);
    return () => clearTimeout(timer);
  }, [showCheckoutSuccess]);

  const handleCheckout = async (planCode: 'pro_3m_150' | 'followup_monthly_1999') => {
    try {
      trackJobSearch('upgrade_started', { plan: planCode, surface: 'profile' });
      setBillingLoading('checkout');
      setBillingError(null);
      const response = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode, locale }),
      });
      const data = await response.json();
      if (!response.ok || !data?.data?.url) {
        throw new Error(data?.error || t('billing.errors.checkout'));
      }
      window.location.href = data.data.url as string;
    } catch (error) {
      setBillingError(error instanceof Error ? error.message : t('billing.errors.checkout'));
      setBillingLoading('idle');
    }
  };

  const handlePortal = async () => {
    try {
      setBillingLoading('portal');
      setBillingError(null);
      const response = await fetch('/api/billing/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale }),
      });
      const data = await response.json();
      if (!response.ok || !data?.data?.url) {
        throw new Error(data?.error || t('billing.errors.portal'));
      }
      window.location.href = data.data.url as string;
    } catch (error) {
      setBillingError(error instanceof Error ? error.message : t('billing.errors.portal'));
      setBillingLoading('idle');
    }
  };

  const { planCode, displayStatus, neverExpires, showBuyPro, showBuyFollowup, showManage } =
    getBillingState(billingProfile);
  const nameKey = planNameKey(planCode);
  const planName = nameKey ? t(`billing.planNames.${nameKey}` as Parameters<typeof t>[0]) : planCode;

  const statusLabels: Record<string, string> = {
    none: t('billing.statusLabels.none'),
    trialing: t('billing.statusLabels.trialing'),
    past_due: t('billing.statusLabels.past_due'),
    unpaid: t('billing.statusLabels.unpaid'),
    canceled: t('billing.statusLabels.canceled'),
    expired: t('billing.statusLabels.expired'),
    incomplete: t('billing.statusLabels.incomplete'),
  };
  const expiresAt = billingProfile?.entitlements?.expiresAt ?? billingProfile?.entitlements?.currentPeriodEnd;

  return (
    <>
      {showCheckoutSuccess && <CheckoutSuccessBanner t={t} />}

      <m.div {...fadeInUp} className="bg-card border border-border rounded-lg p-5 md:p-8">
        <ProfileCardHeader title={t('billing.title')} className="mb-5" />

        {syncing && (
          <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('billing.syncing')}
          </div>
        )}

        {displayStatus === null ? (
          // While the profile loads, never a guessed plan or status.
          <div
            data-testid="billing-status"
            aria-busy="true"
            className="h-14 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
          />
        ) : (
          <>
            <p className="text-lg font-bold text-foreground">{planName}</p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {/* An active plan is the normal case; only another status is worth saying. */}
              {displayStatus !== 'active' && (
                <span data-testid="billing-status" className="font-bold text-warning">
                  {statusLabels[displayStatus] ?? displayStatus}
                </span>
              )}
              {expiresAt ? (
                <span>
                  {t('billing.expiresAt')} {new Date(expiresAt).toLocaleDateString(locale)}
                </span>
              ) : (
                neverExpires && <span>{t('billing.noExpiry')}</span>
              )}
              <span>{tPricing(`model.${billingProfile?.entitlements?.modelTier ?? 'haiku'}`)}</span>
            </div>
          </>
        )}

        {billingProfile?.entitlements?.remainingByFeature && (
          <UsageList
            remainingByFeature={billingProfile.entitlements.remainingByFeature}
            limitByFeature={billingProfile.entitlements.limitByFeature}
            planCode={planCode}
            t={t}
          />
        )}

        {billingError && <p className="mt-4 text-sm text-destructive">{billingError}</p>}

        {(showBuyPro || showBuyFollowup || showManage) && (
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {showBuyPro && (
              // A lapsed customer's primary is the follow-up offer below.
              <Button
                variant={showBuyFollowup ? 'outline' : 'default'}
                className="gap-2"
                disabled={billingLoading !== 'idle'}
                onClick={() => handleCheckout('pro_3m_150')}
              >
                {t('billing.buyPro', { price: formatEur(BILLING_PRICES.proOneOffEur, locale) })}
              </Button>
            )}
            {showBuyFollowup && (
              <div className="order-first w-full rounded-lg border border-accent/30 bg-accent/5 p-4">
                <p className="font-bold text-foreground flex items-center gap-2">
                  <AlertTriangle className="size-4 text-accent-link" />
                  {t('billing.followup.title')}
                </p>
                <p className="text-sm text-muted-foreground mt-1">{t('billing.followup.subtitle')}</p>
                <div className="mt-4 flex flex-col sm:flex-row gap-3">
                  <Button
                    className="gap-2"
                    disabled={billingLoading !== 'idle'}
                    onClick={() => handleCheckout('followup_monthly_1999')}
                  >
                    <CreditCard className="size-4" />
                    {t('billing.followup.cta', { price: formatEur(BILLING_PRICES.followupMonthlyEur, locale) })}
                  </Button>
                </div>
              </div>
            )}
            {showManage && !showBuyFollowup && (
              <Button
                variant={showBuyPro ? 'outline' : 'default'}
                className="gap-2"
                disabled={billingLoading !== 'idle'}
                onClick={handlePortal}
              >
                <CreditCard className="size-4" />
                {t('billing.manage')}
              </Button>
            )}
            <Button variant="outline" className="gap-2" asChild>
              <Link href="/pricing">
                <ExternalLink className="size-4" />
                {t('billing.viewPricing')}
              </Link>
            </Button>
          </div>
        )}

        {user && <WithdrawalCard />}
      </m.div>
    </>
  );
}
