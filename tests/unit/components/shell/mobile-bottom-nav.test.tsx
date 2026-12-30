import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/job-search' }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => nav.pathname,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
  useLocale: () => 'es',
}));

import { MobileBottomNav } from '@/components/shell/mobile-bottom-nav';
import { useFullScreenView } from '@/components/shared/floating-slots';
import { VoiceCallScreen, type VoiceCallScreenProps } from '@/components/voice-interview/voice-call-screen';

const tabBar = () => screen.queryByRole('navigation', { name: 'label' });

function liveCall(): React.ReactElement {
  const props: VoiceCallScreenProps = {
    status: 'live',
    error: null,
    micIssue: null,
    company: 'amazon',
    role: 'Product Manager',
    captions: [],
    elapsedSeconds: 75,
    plannedSeconds: 900,
    muted: false,
    textOnly: false,
    interviewerState: 'listening',
    liveFeedback: false,
    coachVisible: false,
    coachTips: [],
    onToggleCoach: vi.fn(),
    getLevel: () => 0,
    onToggleMute: vi.fn(),
    onEnd: vi.fn(),
    onCancel: vi.fn(),
    onSendTyped: vi.fn(() => true),
    onRetry: vi.fn(),
    onContinueInText: vi.fn(),
    onBackToSetup: vi.fn(),
  };
  return <VoiceCallScreen {...props} />;
}

/** Stands in for the CV editor (Studio / Interview), which claims the screen the same way. */
function FullScreenEditor(): null {
  useFullScreenView();
  return null;
}

describe('MobileBottomNav', () => {
  it.each(['/job-search', '/applications', '/cv-roast', '/resume-builder', '/mock-interview'])(
    'shows on %s',
    (pathname) => {
      nav.pathname = pathname;
      render(<MobileBottomNav />);
      expect(tabBar()).toBeInTheDocument();
    },
  );

  it('marks the current tab and links the tools tab to the tools index', () => {
    nav.pathname = '/applications';
    render(<MobileBottomNav />);

    expect(screen.getByRole('link', { name: 'applications' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'home' })).toHaveAttribute('href', '/job-search');
    expect(screen.getByRole('link', { name: 'tools' })).toHaveAttribute('href', '/tools');
    expect(screen.getByRole('link', { name: 'tools' })).not.toHaveAttribute('aria-current');
  });

  // HIG: tab bars use the fill variant of a symbol to show the selected tab, not colour alone.
  it('fills the glyph of the selected tab only, at the 24px tab bar size', () => {
    nav.pathname = '/applications';
    render(<MobileBottomNav />);

    const glyph = (name: string) => screen.getByRole('link', { name }).querySelector('svg');
    expect(glyph('applications')).toHaveAttribute('data-selected', 'true');
    for (const name of ['home', 'tools', 'profile']) expect(glyph(name)).not.toHaveAttribute('data-selected');
    for (const name of ['home', 'applications', 'tools', 'profile']) {
      expect(glyph(name)).toHaveClass('size-6');
      expect(glyph(name)).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('marks the tools tab on a tool page', () => {
    nav.pathname = '/cv-roast';
    render(<MobileBottomNav />);
    expect(screen.getByRole('link', { name: 'tools' })).toHaveAttribute('aria-current', 'page');
  });

  // The live call renders inline on /mock-interview, so the URL cannot tell it apart from the setup.
  it('hides while the voice call is on screen and comes back when it ends', () => {
    nav.pathname = '/mock-interview';
    const { rerender } = render(
      <>
        <MobileBottomNav />
        {liveCall()}
      </>,
    );
    expect(tabBar()).not.toBeInTheDocument();

    rerender(<MobileBottomNav />);
    expect(tabBar()).toBeInTheDocument();
  });

  // /mock-interview/session/<id> is the report after the call, a normal page.
  it('shows on the after-call report', () => {
    nav.pathname = '/mock-interview/session/abc';
    render(<MobileBottomNav />);
    expect(tabBar()).toBeInTheDocument();
  });

  it('hides while the CV editor claims the screen, whatever the URL', () => {
    nav.pathname = '/resume-builder/abc';
    const { rerender } = render(<MobileBottomNav />);
    // Loading, not-found and other states of the editor URL keep the bar.
    expect(tabBar()).toBeInTheDocument();

    rerender(
      <>
        <MobileBottomNav />
        <FullScreenEditor />
      </>,
    );
    expect(tabBar()).not.toBeInTheDocument();
  });
});
