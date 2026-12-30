'use client';

import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { usePricingViewBeacon } from '@/hooks/use-pricing-view-beacon';
import { Suspense, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { m } from 'framer-motion';
import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import type { Locale } from '@/i18n/routing';
import { useRouter, Link } from '@/i18n/navigation';
import { Loader2 } from 'lucide-react';
import PageLayout from '@/components/general/page-layout';
import { FullPageSpinner } from '@/components/shared/spinner';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { SessionPendingGuard } from '@/components/session/session-pending-guard';
import { Button } from '@/components/ui/button';
import { useQuery } from 'convex/react';
import { api } from '@/../convex/_generated/api';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { campaignFromParams, checkoutResumePath, pickCampaignParams } from '@/lib/billing/checkout-campaign';
import { startCheckout } from '@/lib/billing/start-checkout';
import { pendingTouchParams, withSearchParams } from '@/lib/acquisition';
import { PricingCardContent, isRecommendedPlan, type PlanId } from '@/components/shared/pricing-card';
import { EnterpriseBanner } from '@/components/shared/enterprise-banner';
import { PricingFaqSection } from '@/components/shared/pricing-faq-section';
import { PageHeader } from '@/components/shared/page-header';
import { fadeInUp } from '@/lib/constants/animations';

type PaidPlanId = Exclude<PlanId, 'free'>;
type CheckoutPlanCode = 'pro_3m_150';

/** The plan on sale. Elite was retired (24/11/2026); old and internal codes still map below. */
const CHECKOUT_PLAN_CODES: Record<PaidPlanId, CheckoutPlanCode> = {
  pro: 'pro_3m_150',
};

// Elite (old purchases, admin and tester access) covers everything Pro has: the Pro card says so.
const PLAN_CODE_TO_ID: Record<string, PlanId> = {
  free: 'free',
  pro_monthly_4900: 'pro',
  pro_3m_150: 'pro',
  elite_3m_500: 'pro',
  elite_6m_1500: 'pro',
  followup_monthly_1999: 'pro',
};

const PLAN_IDS: PlanId[] = ['free', 'pro'];

const GRID_CLASSES: Record<number, string> = {
  1: 'flex justify-center',
  2: 'grid md:grid-cols-2 gap-6 max-w-2xl mx-auto',
};

function isPaidPlanId(value: string | null): value is PaidPlanId {
  return value === 'pro';
}

type PlanActionState = 'loading' | 'coveredByElite' | 'currentPaid' | 'currentFree' | 'buy';

/** What the page needs from the entitlements: the card that is theirs, and whether Free still shows. */
function planStatus(
  entitlements: { planCode?: string; status?: string } | null | undefined,
  { isAuthenticated, authLoading }: { isAuthenticated: boolean; authLoading: boolean },
) {
  const isLoadingEntitlements = authLoading || (isAuthenticated && entitlements === undefined);
  const planCode = entitlements?.planCode ?? 'free';
  const currentPlanId: PlanId = PLAN_CODE_TO_ID[planCode] ?? 'free';
  return {
    isLoadingEntitlements,
    currentPlanId,
    isEliteHolder: !isLoadingEntitlements && isAuthenticated && planCode.startsWith('elite_'),
    isFollowupHolder: !isLoadingEntitlements && isAuthenticated && planCode === 'followup_monthly_1999',
    hasPaidPlan: !isLoadingEntitlements && (currentPlanId !== 'free' || entitlements?.status === 'expired'),
  };
}

function planActionState(p: {
  loading: boolean;
  coveredByElite: boolean;
  isCurrentPlan: boolean;
  planId: PlanId;
}): PlanActionState {
  if (p.loading) return 'loading';
  if (p.coveredByElite) return 'coveredByElite';
  if (p.isCurrentPlan) return p.planId === 'free' ? 'currentFree' : 'currentPaid';
  return 'buy';
}

/** The entitlement-dependent slot at the bottom of a plan card. */
function PlanAction({
  state,
  label,
  recommended,
  busy,
  disabled,
  onBuy,
}: {
  state: PlanActionState;
  label: string;
  recommended: boolean;
  busy: boolean;
  disabled: boolean;
  onBuy: () => void;
}): React.ReactElement | null {
  const t = useTranslations('pages.pricing');
  const manage = (
    <Button variant="outline" className="w-full min-h-11" asChild>
      <Link href="/profile/plan">{t('manage')}</Link>
    </Button>
  );
  switch (state) {
    case 'loading':
      return <div aria-hidden="true" className="h-11 w-full rounded-lg bg-muted animate-pulse" />;
    case 'coveredByElite':
      return (
        <div className="space-y-2">
          <p className="text-center text-sm text-muted-foreground">{t('includedInElite')}</p>
          {manage}
        </div>
      );
    case 'currentPaid':
      return manage;
    case 'currentFree':
      // Nothing to buy or manage: the card's badge already says it is the current plan.
      return null;
    case 'buy':
      return (
        <Button
          variant={recommended ? 'default' : 'outline'}
          className="w-full min-h-11 gap-2"
          disabled={disabled}
          onClick={onBuy}
        >
          {busy && <Loader2 className="size-4 animate-spin" />}
          {label}
        </Button>
      );
  }
}

/**
 * Copies the query into the page's state. Reading it in `PricingContent` itself would
 * hold the whole plan grid out of the static HTML behind a Suspense fallback; only
 * this reader waits for the browser.
 */
function SearchParamsReader({ onChange }: { onChange: (params: URLSearchParams) => void }): null {
  const searchParams = useSearchParams();
  useEffect(() => {
    onChange(new URLSearchParams(searchParams.toString()));
  }, [searchParams, onChange]);
  return null;
}

function PricingContent(): React.ReactElement {
  const t = useTranslations('pages.pricing');
  const locale = useLocale() as Locale;
  const { push } = useRouter();
  // Deliberately copied after hydration: /pricing is prerendered once for every query,
  // so the static HTML must not depend on it. Empty until then, which is safe because
  // the query (campaign, `plan` + `checkout=1` resume) is only acted on after a click or
  // once the session is known, both later than this copy.
  const [searchParams, setSearchParams] = useState(() => new URLSearchParams());
  const planParam = searchParams.get('plan');
  const resumePlanId = searchParams.get('checkout') === '1' && isPaidPlanId(planParam) ? planParam : null;
  // Guest-first: without a session the plans and CTAs are final in the server
  // HTML, so hydration matches and guests never see the CTA placeholder.
  const { isAuthenticated, isLoading: authLoading } = useGuestFirstAuth();
  const entitlements = useQuery(api.billing.getMyEntitlements, isAuthenticated ? {} : 'skip');
  const { isLoadingEntitlements, currentPlanId, isEliteHolder, isFollowupHolder, hasPaidPlan } = planStatus(
    entitlements,
    {
      isAuthenticated,
      authLoading,
    },
  );
  const [loading, setLoading] = useState<PlanId | null>(null);
  const [error, setError] = useState<{ planId: PlanId; message: string } | null>(null);
  const resumedCheckoutRef = useRef(false);
  const trackJobSearch = useJobSearchEvents();

  async function handleCheckout(planCode: CheckoutPlanCode): Promise<void> {
    trackJobSearch('upgrade_started', { plan: planCode, surface: 'pricing' });
    // A campaign link (`?promo=CYBER99&utm_…`) applies its code and keeps its source.
    await startCheckout(planCode, locale, t('checkoutError'), campaignFromParams(searchParams));
  }

  async function handleCta(planId: PlanId): Promise<void> {
    if (planId === 'free') {
      push('/auth/signup');
      return;
    }

    // A guest logs in (most campaign recipients have an account; its sign-up link keeps the
    // redirect) and comes back to checkout, campaign kept.
    if (!isAuthenticated) {
      // The link's own campaign, else the in-memory landing touch (#305): the login round trip loses memory.
      const redirect = withSearchParams(
        checkoutResumePath(locale, planId, pickCampaignParams(searchParams)),
        pendingTouchParams(),
      );
      push(getAuthNavigationHref('/auth/login', { redirect }));
      return;
    }

    try {
      setLoading(planId);
      setError(null);
      await handleCheckout(CHECKOUT_PLAN_CODES[planId]);
    } catch (err) {
      setError({ planId, message: err instanceof Error ? err.message : t('checkoutError') });
      setLoading(null);
    }
  }

  // A guest who clicked a paid plan came back through login with `checkout=1`:
  // start checkout for them exactly once, and only when they still need it.
  const canResumeCheckout =
    resumePlanId !== null && isAuthenticated && !isLoadingEntitlements && currentPlanId === 'free';
  useEffect(() => {
    if (!canResumeCheckout || resumedCheckoutRef.current || !resumePlanId) return;
    resumedCheckoutRef.current = true;
    // Drop `checkout=1` first so Back from Stripe lands on the plain pricing page.
    const url = new URL(window.location.href);
    url.searchParams.delete('checkout');
    window.history.replaceState(window.history.state, '', url);
    void handleCta(resumePlanId);
    // handleCta is recreated every render; the ref makes re-runs a no-op.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canResumeCheckout]);

  const visiblePlanIds = PLAN_IDS.filter((id) => !(id === 'free' && hasPaidPlan));
  const gridClass = GRID_CLASSES[visiblePlanIds.length] ?? 'grid md:grid-cols-3 gap-6';

  return (
    <section className="py-12 md:py-20">
      <Suspense fallback={null}>
        <SearchParamsReader onChange={setSearchParams} />
      </Suspense>
      <div className="container mx-auto px-4 max-w-5xl">
        {/* Header */}
        {/* Static: the subtitle is this page's LCP, so it must not wait for hydration. */}
        <div className="mb-12">
          <PageHeader title={t('title')} subtitle={t('subtitle')} size="lg" />
        </div>

        {/* Plan cards: rendered immediately; only the entitlement-dependent CTA waits. */}
        <div className={gridClass} aria-busy={isLoadingEntitlements}>
          {visiblePlanIds.map((planId) => {
            const isRecommended = isRecommendedPlan(planId);
            // An Elite holder (old purchase, admin or tester access) has Elite, not Pro: say so on the Pro card.
            const coveredByElite = planId === 'pro' && isEliteHolder;
            // Follow-up is a lower tier: its holder can still buy Pro from the Pro card.
            const canUpgradeToPro = planId === 'pro' && isFollowupHolder;
            const isCurrentPlan =
              !isLoadingEntitlements &&
              isAuthenticated &&
              currentPlanId === planId &&
              !coveredByElite &&
              !canUpgradeToPro;

            return (
              <div key={planId}>
                <PricingCardContent planId={planId} isCurrentPlan={isCurrentPlan}>
                  <PlanAction
                    state={planActionState({ loading: isLoadingEntitlements, coveredByElite, isCurrentPlan, planId })}
                    label={t(`plans.${planId}.cta`)}
                    recommended={isRecommended}
                    busy={loading === planId}
                    disabled={loading !== null}
                    onBuy={() => void handleCta(planId)}
                  />
                  {error?.planId === planId && (
                    <p role="alert" className="mt-3 text-center text-sm text-destructive">
                      {error.message}
                    </p>
                  )}
                </PricingCardContent>
              </div>
            );
          })}
        </div>

        {/* FAQ */}
        <m.div {...fadeInUp} transition={{ ...fadeInUp.transition, delay: 0.25 }} className="mt-16">
          <PricingFaqSection />
        </m.div>

        {/* Enterprise banner */}
        <m.div {...fadeInUp} transition={{ ...fadeInUp.transition, delay: 0.35 }} className="mt-12">
          <EnterpriseBanner />
        </m.div>
      </div>
    </section>
  );
}

// Loaded only for signed-in visitors, so guests do not download the app shell.
const SignedInAppShell = dynamic(
  () => import('@/components/shell/authenticated-shell').then((mod) => mod.SignedInAppShell),
  { loading: FullPageSpinner },
);

/**
 * Guests get the public site frame in the server HTML. A signed-in user stays
 * inside the app shell (sidebar) instead of jumping to the public header.
 */
function PricingFrame({ children }: { children: React.ReactNode }): React.ReactElement {
  const { isAuthenticated, isLoading, isSessionPending } = useGuestFirstAuth();
  if (isLoading) return <FullPageSpinner />;
  if (isAuthenticated) return <SignedInAppShell>{children}</SignedInAppShell>;
  // The static HTML is this guest frame; a browser with a session sees the spinner until it is read.
  return (
    <SessionPendingGuard pending={isSessionPending} placeholder={<FullPageSpinner />}>
      <PageLayout hideNewsletter>{children}</PageLayout>
    </SessionPendingGuard>
  );
}

export default function PricingPage(): React.ReactElement {
  usePricingViewBeacon();
  return (
    <PricingFrame>
      <PricingContent />
    </PricingFrame>
  );
}
