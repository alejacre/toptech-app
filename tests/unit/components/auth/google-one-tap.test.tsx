import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { isLoading: false, isAuthenticated: false },
  signIn: vi.fn(),
  replace: vi.fn(),
  finishScriptLoad: undefined as (() => void) | undefined,
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => mocks.auth,
}));

vi.mock('@convex-dev/auth/react', () => ({
  useAuthActions: () => ({ signIn: mocks.signIn }),
}));

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => ({ captureEvent: vi.fn() }),
}));

// Like next/script, the download completes later and runs the `onReady` of the
// first mount, whatever the component wants by then.
vi.mock('next/script', () => ({
  default: function ScriptStub({ src, onReady }: { src: string; onReady?: () => void }) {
    mocks.finishScriptLoad ??= () => onReady?.();
    return <script data-testid="gis-script" data-src={src} />;
  },
}));

import { GoogleOneTap } from '@/components/auth/google-one-tap';

const CLIENT_ID = 'one-tap-test.apps.googleusercontent.com';
const CONSENT_KEY = 'toptech-cookie-consent';

function storeConsent(preferences: boolean): void {
  const consent = { essential: true, analytics: false, preferences, timestamp: Date.now() };
  localStorage.setItem(CONSENT_KEY, JSON.stringify(consent));
  window.dispatchEvent(new CustomEvent('cookie-consent-changed', { detail: consent }));
}

const gis = { initialize: vi.fn(), prompt: vi.fn(), cancel: vi.fn() };

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_ONE_TAP_CLIENT_ID', CLIENT_ID);
  mocks.auth = { isLoading: false, isAuthenticated: false };
  mocks.finishScriptLoad = undefined;
  window.google = { accounts: { id: gis } };
  localStorage.removeItem(CONSENT_KEY);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  delete window.google;
});

describe('GoogleOneTap', () => {
  it.each([
    ['no client ID is configured', () => vi.stubEnv('NEXT_PUBLIC_GOOGLE_ONE_TAP_CLIENT_ID', '')],
    ['the visitor declined preference cookies', () => storeConsent(false)],
    [
      'the visitor is already signed in',
      () => {
        storeConsent(true);
        mocks.auth = { isLoading: false, isAuthenticated: true };
      },
    ],
  ])('does not load Google Identity Services when %s', (_label, arrange) => {
    arrange();

    render(<GoogleOneTap />);

    expect(screen.queryByTestId('gis-script')).toBeNull();
    expect(gis.prompt).not.toHaveBeenCalled();
  });

  it('loads and prompts only once preference cookies are accepted', () => {
    render(<GoogleOneTap />);
    expect(screen.queryByTestId('gis-script')).toBeNull();

    act(() => storeConsent(true));
    expect(screen.getByTestId('gis-script').dataset.src).toBe('https://accounts.google.com/gsi/client?hl=es');
    act(() => mocks.finishScriptLoad?.());

    expect(gis.initialize).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT_ID, auto_select: false }));
    expect(gis.prompt).toHaveBeenCalledTimes(1);
  });

  it('does not prompt when consent is revoked while the script downloads', () => {
    storeConsent(true);
    render(<GoogleOneTap />);

    act(() => storeConsent(false));
    act(() => mocks.finishScriptLoad?.());

    expect(gis.prompt).not.toHaveBeenCalled();
  });

  it.each([
    ['accepted', () => mocks.signIn.mockResolvedValue({ signingIn: true })],
    ['rejected', () => mocks.signIn.mockRejectedValue(new Error('EMAIL_ALREADY_IN_USE'))],
  ])('sends the Google credential to Convex and continues on the login page when %s', async (_label, arrange) => {
    arrange();
    storeConsent(true);
    render(<GoogleOneTap />);
    act(() => mocks.finishScriptLoad?.());
    const { callback } = gis.initialize.mock.calls[0][0] as { callback: (r: { credential: string }) => void };

    act(() => callback({ credential: 'google-id-token' }));

    expect(mocks.signIn).toHaveBeenCalledWith('google-one-tap', { credential: 'google-id-token' });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/auth/login'));
  });
});
