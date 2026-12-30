import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CookieBanner from '@/components/cookie-banner';
import { openCookieSettings, type CookieConsent } from '@/lib/consent';
import { closeTour, startTour } from '@/components/shell/tour/tour-state';

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
      const domProps = Object.fromEntries(
        Object.entries(props).filter(([k]) => !['initial', 'animate', 'exit', 'transition', 'variants'].includes(k)),
      );
      return <div {...domProps}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('CookieBanner consent events', () => {
  const received: Event[] = [];
  const listener = (e: Event) => received.push(e);

  beforeEach(() => {
    localStorage.clear();
    received.length = 0;
    window.addEventListener('cookie-consent-changed', listener);
  });

  afterEach(() => {
    window.removeEventListener('cookie-consent-changed', listener);
  });

  it('dispatches cookie-consent-changed exactly once, always with the consent payload', () => {
    render(<CookieBanner />);
    fireEvent.click(screen.getByText('accept'));

    // A second, payload-less Event would make PostHog/Clarity listeners read
    // `detail.analytics` on undefined and throw on every accept/reject.
    expect(received).toHaveLength(1);
    const detail = (received[0] as CustomEvent<CookieConsent>).detail;
    expect(detail).toMatchObject({ essential: true, analytics: true, preferences: true });
    expect(detail.timestamp).toBeGreaterThan(0);
  });

  it('rejecting also emits a single event with analytics disabled', () => {
    render(<CookieBanner />);
    fireEvent.click(screen.getByText('reject'));

    expect(received).toHaveLength(1);
    expect((received[0] as CustomEvent<CookieConsent>).detail).toMatchObject({ analytics: false, preferences: false });
  });
});

describe('CookieBanner settings reopened after a choice', () => {
  beforeEach(() => localStorage.clear());

  it('shows the stored choice, so saving without a change keeps analytics on', () => {
    const stored: CookieConsent = { essential: true, analytics: true, preferences: false, timestamp: 1 };
    localStorage.setItem('toptech-cookie-consent', JSON.stringify(stored));
    const received: CookieConsent[] = [];
    const listener = (e: Event) => received.push((e as CustomEvent<CookieConsent>).detail);
    window.addEventListener('cookie-consent-changed', listener);

    render(<CookieBanner />);
    act(() => openCookieSettings());
    expect(screen.getByRole('switch', { name: 'categories.analytics.label' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'categories.preferences.label' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    fireEvent.click(screen.getByText('savePreferences'));
    window.removeEventListener('cookie-consent-changed', listener);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ analytics: true, preferences: false });
  });
});

describe('CookieBanner during a guided tour', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => act(() => closeTour('skipped')));

  it('waits behind an open tour and shows again when it ends', () => {
    render(<CookieBanner />);
    expect(screen.getByText('accept')).toBeInTheDocument();

    act(() => startTour('user-1'));
    expect(screen.queryByText('accept')).not.toBeInTheDocument();

    act(() => closeTour('finished'));
    expect(screen.getByText('accept')).toBeInTheDocument();
  });

  it('stays compact on mobile without losing the configure option or equal reject/accept weight', () => {
    render(<CookieBanner />);
    // Mobile shows the short message; the full one is for wider screens.
    expect(screen.getByText('messageShort')).toHaveClass('md:hidden');
    // The icon-only configure button keeps an accessible name and still opens settings.
    fireEvent.click(screen.getByRole('button', { name: 'configure' }));
    expect(screen.getByText('configTitle')).toBeInTheDocument();
  });

  it('gives reject and accept the same size (AEPD: rejecting is as easy as accepting)', () => {
    render(<CookieBanner />);
    const reject = screen.getByRole('button', { name: 'reject' });
    const accept = screen.getByRole('button', { name: 'accept' });
    expect(reject.className).toContain('flex-1');
    expect(accept.className).toContain('flex-1');
  });
});

describe('CookieBanner height for bottom bars', () => {
  beforeEach(() => localStorage.clear());

  it('publishes how much of the screen bottom it covers while open, and clears it once answered', () => {
    render(<CookieBanner />);
    expect(document.documentElement.style.getPropertyValue('--cookie-banner-h')).toMatch(/^\d+px$/);

    fireEvent.click(screen.getByText('accept'));

    expect(document.documentElement.style.getPropertyValue('--cookie-banner-h')).toBe('');
  });
});
