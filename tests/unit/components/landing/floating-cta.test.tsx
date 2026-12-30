import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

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

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => (key === 'ctaHref' ? '/auth/signup' : key),
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => ({ captureCta: vi.fn() }),
}));

import { FloatingCta } from '@/components/landing/shared/floating-cta';

const CONSENT_KEY = 'toptech-cookie-consent';

function scrollTo(y: number): void {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
  act(() => {
    vi.runAllTimers();
  });
}

describe('FloatingCta', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id));
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('stays hidden after scrolling while cookie consent is unanswered', () => {
    render(<FloatingCta />);
    scrollTo(800);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows after scrolling when consent is already stored', () => {
    localStorage.setItem(
      CONSENT_KEY,
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: Date.now() }),
    );
    render(<FloatingCta />);
    scrollTo(800);
    expect(screen.getByRole('link', { name: /cta/ })).toHaveAttribute('href', '/auth/signup');
  });

  it('appears once the banner dispatches cookie-consent-changed', () => {
    render(<FloatingCta />);
    scrollTo(800);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    localStorage.setItem(
      CONSENT_KEY,
      JSON.stringify({ essential: true, analytics: true, preferences: true, timestamp: Date.now() }),
    );
    act(() => {
      window.dispatchEvent(new Event('cookie-consent-changed'));
    });
    expect(screen.getByRole('link', { name: /cta/ })).toBeVisible();
  });

  it('hides again while the footer is inside the viewport', () => {
    localStorage.setItem(
      CONSENT_KEY,
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: Date.now() }),
    );
    const footer = document.createElement('footer');
    footer.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
    document.body.appendChild(footer);
    try {
      render(<FloatingCta />);
      scrollTo(800);
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    } finally {
      footer.remove();
    }
  });
});
