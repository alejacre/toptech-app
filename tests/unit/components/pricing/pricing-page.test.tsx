import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { mockUseQuery } from '../../../mocks/convex';

type CurrentUser = {
  isLoading: boolean;
  isAuthenticated: boolean;
  user: { _id: string } | null;
  isSessionPending?: boolean;
};
type Entitlements = { planCode: string; status: string } | undefined;

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  locale: 'es',
  searchParams: new URLSearchParams(),
  currentUser: { isLoading: false, isAuthenticated: false, user: null } as CurrentUser,
  entitlements: undefined as Entitlements,
  fetch: vi.fn(),
  assign: vi.fn(),
}));

const mockTrack = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mockTrack }));
// The anonymous pricing-view beacon has its own test; keep fetch for checkout here.
vi.mock('@/hooks/use-pricing-view-beacon', () => ({ usePricingViewBeacon: () => {} }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => mocks.locale,
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => mocks.currentUser,
}));

vi.mock('@/hooks/use-guest-first-auth', () => ({ useGuestFirstAuth: () => mocks.currentUser }));

vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: React.PropsWithChildren) => <div data-testid="public-layout">{children}</div>,
}));

// The signed-in app shell is a next/dynamic import; render a stand-in synchronously.
vi.mock('next/dynamic', () => ({
  default: () =>
    function AppShell({ children }: React.PropsWithChildren) {
      return <div data-testid="app-shell">{children}</div>;
    },
}));

// The FAQ needs t.raw, which the global next-intl mock does not provide.
vi.mock('@/components/shared/pricing-faq-section', () => ({
  PricingFaqSection: () => null,
}));

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
      const domProps = Object.fromEntries(
        Object.entries(props).filter(([k]) => !['initial', 'animate', 'exit', 'transition', 'variants'].includes(k)),
      );
      return <div {...domProps}>{children}</div>;
    },
  },
}));

import PricingPage from '@/app/[locale]/(public)/pricing/page';
import { capturePendingTouch, clearStoredTouch } from '@/lib/acquisition';

const GUEST: CurrentUser = { isLoading: false, isAuthenticated: false, user: null };
const MEMBER: CurrentUser = { isLoading: false, isAuthenticated: true, user: { _id: 'user-1' } };
const FREE_PLAN: Entitlements = { planCode: 'free', status: 'active' };
const PRO_PLAN: Entitlements = { planCode: 'pro_3m_150', status: 'active' };
const CHECKOUT_URL = 'https://checkout.stripe.test/session';

function checkoutResponse(ok: boolean, body: Record<string, unknown>) {
  return { ok, json: async () => body };
}

function sentBody(call: unknown[]): Record<string, unknown> {
  const init = call[1] as { body: string };
  return JSON.parse(init.body) as Record<string, unknown>;
}

function sentPlanCode(call: unknown[]): string {
  return sentBody(call).planCode as string;
}

describe('PricingPage', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    mocks.locale = 'es';
    mocks.searchParams = new URLSearchParams();
    mocks.currentUser = GUEST;
    mocks.entitlements = undefined;
    clearStoredTouch();
    mocks.fetch.mockResolvedValue(checkoutResponse(true, { data: { url: CHECKOUT_URL } }));
    vi.stubGlobal('fetch', mocks.fetch);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: mocks.assign },
    });
    mockUseQuery.mockImplementation((ref, args) => {
      const name = getFunctionName(ref as Parameters<typeof getFunctionName>[0]);
      if (name === 'billing:getMyEntitlements') return args === 'skip' ? undefined : mocks.entitlements;
      return undefined;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  // /pricing is prerendered: its HTML is the guest frame with every plan, and a browser
  // holding a session sees the spinner instead until the session is read.
  describe('before the browser has read the session', () => {
    it('renders the plans in the guest frame, with a spinner held for a browser with a session', () => {
      mocks.currentUser = { ...GUEST, isSessionPending: true };
      const { container } = render(<PricingPage />);
      const guestView = container.querySelector('[data-session-guest]');
      expect(guestView).toContainElement(screen.getByTestId('public-layout'));
      for (const plan of ['free', 'pro']) {
        expect(within(guestView as HTMLElement).getByText(`plans.${plan}.name`)).toBeInTheDocument();
      }
      expect(container.querySelector('[data-session-placeholder]')).toContainElement(screen.getByRole('status'));
    });

    it('drops both markers once the session is known to be absent', () => {
      const { container } = render(<PricingPage />);
      expect(screen.getByTestId('public-layout')).toBeInTheDocument();
      expect(container.querySelector('[data-session-guest]')).toBeNull();
      expect(container.querySelector('[data-session-placeholder]')).toBeNull();
    });
  });

  describe('checkout intent carried through login', () => {
    it('starts Stripe checkout once for a free member who returns with checkout=1', async () => {
      mocks.searchParams = new URLSearchParams('plan=pro&checkout=1');
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      const { rerender } = render(<PricingPage />);

      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
      expect(mocks.fetch.mock.calls[0][0]).toBe('/api/billing/checkout');
      expect(sentPlanCode(mocks.fetch.mock.calls[0])).toBe('pro_3m_150');
      await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith(CHECKOUT_URL));

      // Re-renders (entitlement refetches) must not open a second session.
      rerender(<PricingPage />);
      rerender(<PricingPage />);
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    });

    it('never auto-checks-out a guest; the Pro CTA sends them to login with the resume URL', async () => {
      const user = userEvent.setup();
      mocks.searchParams = new URLSearchParams('plan=pro&period=monthly&checkout=1');
      mocks.currentUser = GUEST;

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      expect(mocks.fetch).not.toHaveBeenCalled();
      // The retired `period` param is dropped from the resume URL.
      // Most campaign recipients already have an account: login, whose sign-up link keeps the redirect.
      expect(mocks.push).toHaveBeenCalledWith('/auth/login?redirect=%2Fpricing%3Fplan%3Dpro%26checkout%3D1');
    });

    it('carries a campaign link (promo code and utm_*) through login', async () => {
      const user = userEvent.setup();
      mocks.searchParams = new URLSearchParams('plan=pro&promo=CYBER99&utm_source=newsletter&email=a@b.c');
      mocks.currentUser = GUEST;

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      const redirect = new URL(mocks.push.mock.calls[0][0], 'https://x.invalid').searchParams.get('redirect');
      expect(redirect).toBe('/pricing?plan=pro&checkout=1&promo=CYBER99&utm_source=newsletter');
    });

    it('sends only the campaign code with the resumed checkout, never its utm_*; the server checks it', async () => {
      mocks.searchParams = new URLSearchParams('plan=pro&checkout=1&promo=CYBER99&utm_source=newsletter');
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      render(<PricingPage />);

      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
      expect(sentBody(mocks.fetch.mock.calls[0])).toEqual({
        planCode: 'pro_3m_150',
        locale: 'es',
        promoCode: 'CYBER99',
      });
    });

    it('keeps the locale prefix in the resume URL outside the default locale', async () => {
      const user = userEvent.setup();
      mocks.locale = 'fr';
      mocks.currentUser = GUEST;

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      expect(mocks.push).toHaveBeenCalledWith('/auth/login?redirect=%2Ffr%2Fpricing%3Fplan%3Dpro%26checkout%3D1');
    });

    it('ignores an old Elite checkout link: Elite is no longer sold', async () => {
      mocks.searchParams = new URLSearchParams('plan=elite&checkout=1');
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      render(<PricingPage />);

      // Entitlements are in and the page settled on its own Pro CTA, with no checkout started.
      expect(await screen.findByRole('button', { name: 'plans.pro.cta' })).toBeEnabled();
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(screen.queryByText('plans.elite.name')).not.toBeInTheDocument();
    });

    it('treats an old period=monthly link as the 3-month Pro plan: the monthly plan is no longer sold', async () => {
      mocks.searchParams = new URLSearchParams('plan=pro&period=monthly&checkout=1');
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      render(<PricingPage />);

      expect(screen.queryByRole('button', { name: /billingToggle/ })).not.toBeInTheDocument();
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
      expect(sentPlanCode(mocks.fetch.mock.calls[0])).toBe('pro_3m_150');
    });

    it('ignores checkout=1 for a plan that cannot be bought', async () => {
      mocks.searchParams = new URLSearchParams('plan=free&checkout=1');
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      render(<PricingPage />);

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

    it.each(['elite_3m_500', 'elite_6m_1500'])(
      'names an Elite holder (%s, old purchase or admin access) their own plan, with no Pro checkout',
      async (planCode) => {
        mocks.currentUser = MEMBER;
        mocks.entitlements = { planCode, status: 'active' };

        render(<PricingPage />);

        const proCard = screen.getByText('plans.pro.name').closest('.relative') as HTMLElement;
        // Not "Tu plan actual" on Pro: their plan is Elite, which includes everything in Pro.
        expect(await within(proCard).findByText('includedInElite')).toBeInTheDocument();
        expect(within(proCard).queryByText('currentPlan')).not.toBeInTheDocument();
        expect(within(proCard).getByRole('link', { name: 'manage' })).toHaveAttribute('href', '/profile/plan');
        expect(screen.queryByRole('button', { name: 'plans.pro.cta' })).not.toBeInTheDocument();
      },
    );

    it('lets an active Follow-up holder start Pro from the Pro card instead of managing a plan', async () => {
      const user = userEvent.setup();
      mocks.currentUser = MEMBER;
      mocks.entitlements = { planCode: 'followup_monthly_1999', status: 'active' };

      render(<PricingPage />);

      const proCard = screen.getByText('plans.pro.name').closest('.relative') as HTMLElement;
      const cta = await within(proCard).findByRole('button', { name: 'plans.pro.cta' });
      expect(within(proCard).queryByRole('link', { name: 'manage' })).not.toBeInTheDocument();
      expect(within(proCard).queryByText('currentPlan')).not.toBeInTheDocument();
      await user.click(cta);
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
      expect(sentPlanCode(mocks.fetch.mock.calls[0])).toBe('pro_3m_150');
    });

    it('does not auto-fire when the member already has a paid plan', async () => {
      mocks.searchParams = new URLSearchParams('plan=pro&checkout=1');
      mocks.currentUser = MEMBER;
      mocks.entitlements = PRO_PLAN;

      render(<PricingPage />);

      expect(await screen.findByRole('link', { name: 'manage' })).toHaveAttribute('href', '/profile/plan');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mocks.fetch).not.toHaveBeenCalled();
    });
  });

  describe('loading and error states', () => {
    it('renders both cards with a busy grid while entitlements load, and holds the auto-checkout', async () => {
      mocks.searchParams = new URLSearchParams('plan=pro&checkout=1');
      // Signed in, entitlements still on their way (the session itself is confirmed).
      mocks.currentUser = MEMBER;
      mocks.entitlements = undefined;

      render(<PricingPage />);

      const grid = screen.getByText('plans.pro.name').closest('[aria-busy]');
      expect(grid).toHaveAttribute('aria-busy', 'true');
      for (const plan of ['free', 'pro']) {
        expect(within(grid as HTMLElement).getByText(`plans.${plan}.name`)).toBeInTheDocument();
      }
      expect(screen.queryByRole('button', { name: 'plans.pro.cta' })).not.toBeInTheDocument();
      expect(screen.queryByText('currentPlan')).not.toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

    it('clears aria-busy once entitlements are known', () => {
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      render(<PricingPage />);

      expect(screen.getByText('plans.pro.name').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
      expect(screen.getByRole('button', { name: 'plans.pro.cta' })).toBeEnabled();
    });

    it('shows the checkout error as an alert inside the Pro card', async () => {
      const user = userEvent.setup();
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;
      mocks.fetch.mockResolvedValue(checkoutResponse(false, { error: 'Card declined' }));

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Card declined');
      expect(alert).toHaveClass('text-destructive');
      expect(within(alert.parentElement as HTMLElement).getByText('plans.pro.name')).toBeInTheDocument();
      expect(mocks.assign).not.toHaveBeenCalled();
    });

    it('locks the Pro CTA while a checkout is in flight, so a second click opens nothing', async () => {
      const user = userEvent.setup();
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;
      mocks.fetch.mockReturnValue(new Promise(() => {}));

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      expect(screen.getByRole('button', { name: 'plans.pro.cta' })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('plans on sale', () => {
    it('sends a member who clicks Pro straight to Stripe with pro_3m_150', async () => {
      const user = userEvent.setup();
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
      expect(sentBody(mocks.fetch.mock.calls[0])).toEqual({ planCode: 'pro_3m_150', locale: 'es' });
      await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith(CHECKOUT_URL));
      expect(mockTrack).toHaveBeenCalledWith('upgrade_started', { plan: 'pro_3m_150', surface: 'pricing' });
    });

    it('carries the landing campaign in the resume URL, so an OAuth login does not lose it', async () => {
      const user = userEvent.setup();
      capturePendingTouch({ source: 'linkedin', campaign: 'oct', clickIdType: 'gclid', referrerHost: 'x.com' }, 1);

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      const redirect = new URLSearchParams(mocks.push.mock.calls[0][0].split('?')[1]).get('redirect');
      expect(redirect).toBe('/pricing?plan=pro&checkout=1&utm_source=linkedin&utm_campaign=oct&gclid=');
    });

    it('keeps the landing campaign out of the checkout request: Stripe stores no campaign labels', async () => {
      const user = userEvent.setup();
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;
      capturePendingTouch({ source: 'linkedin', medium: 'social', clickIdType: 'gclid' }, 1);

      render(<PricingPage />);

      await user.click(screen.getByRole('button', { name: 'plans.pro.cta' }));

      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
      expect(JSON.parse((mocks.fetch.mock.calls[0][1] as { body: string }).body)).toEqual({
        planCode: 'pro_3m_150',
        locale: 'es',
      });
    });

    it('sells Free and Pro only, Pro recommended, with no Elite card and no coaching session', () => {
      render(<PricingPage />);

      const badge = screen.getByText('recommended');
      const proCard = screen.getByText('plans.pro.name').closest('.relative') as HTMLElement;
      expect(proCard).toContainElement(badge);
      expect(screen.queryByText('plans.elite.name')).not.toBeInTheDocument();
      expect(screen.queryByText(/coachingSession/)).not.toBeInTheDocument();
      expect(screen.getByText('plans.pro.highlight')).toBeInTheDocument();
      expect(screen.getAllByText('guarantee')).toHaveLength(1);
    });
  });

  describe('page frame and current-plan labels (UX-06)', () => {
    it('keeps the public layout for guests', () => {
      render(<PricingPage />);
      expect(screen.getByTestId('public-layout')).toBeInTheDocument();
      expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
    });

    it('keeps a signed-in user inside the app shell', async () => {
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;
      render(<PricingPage />);
      expect(await screen.findByTestId('app-shell')).toBeInTheDocument();
      expect(screen.queryByTestId('public-layout')).not.toBeInTheDocument();
    });

    it('shows Free as the current plan with nothing to manage', async () => {
      mocks.currentUser = MEMBER;
      mocks.entitlements = FREE_PLAN;
      render(<PricingPage />);
      const freeCard = screen.getByText('plans.free.name').closest('.relative') as HTMLElement;
      expect(await within(freeCard).findByText('currentPlan')).toBeInTheDocument();
      expect(within(freeCard).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'manage' })).not.toBeInTheDocument();
    });
  });
});
