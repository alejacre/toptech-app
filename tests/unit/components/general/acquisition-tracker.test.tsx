import React from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConvexError } from 'convex/values';

const mocks = vi.hoisted(() => ({
  current: { isAuthenticated: false, user: null as { _id: string } | null },
  recordFirstTouch: vi.fn(),
  forgetFirstTouch: vi.fn(),
}));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(ref) === 'acquisition:forgetFirstTouch' ? mocks.forgetFirstTouch : mocks.recordFirstTouch,
  };
});

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => mocks.current,
}));

let AcquisitionTracker: typeof import('@/components/general/acquisition-tracker').AcquisitionTracker;

/** A new page load: what the tracker read and sent this page load starts over. */
async function newPageLoad(): Promise<void> {
  vi.resetModules();
  ({ AcquisitionTracker } = await import('@/components/general/acquisition-tracker'));
}
import { clearStoredTouch } from '@/lib/acquisition';

const CONSENT_KEY = 'toptech-cookie-consent';
const TOUCH_KEY = 'toptech-acquisition';

function giveConsent(analytics: boolean) {
  const consent = { essential: true, analytics, preferences: false, timestamp: Date.now() };
  localStorage.setItem(CONSENT_KEY, JSON.stringify(consent));
  window.dispatchEvent(new CustomEvent('cookie-consent-changed', { detail: consent }));
}

function signIn(rerender: (ui: React.ReactElement) => void) {
  mocks.current = { isAuthenticated: true, user: { _id: 'user_1' } };
  rerender(<AcquisitionTracker />);
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  clearStoredTouch();
  mocks.current = { isAuthenticated: false, user: null };
  mocks.recordFirstTouch.mockReset().mockResolvedValue('recorded');
  mocks.forgetFirstTouch.mockReset().mockResolvedValue('none');
  window.history.replaceState(null, '', '/es?utm_source=linkedin&utm_campaign=oct');
  await newPageLoad();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

const DAY_MS = 24 * 60 * 60 * 1000;

function storeTouch(value: unknown) {
  localStorage.setItem(TOUCH_KEY, typeof value === 'string' ? value : JSON.stringify(value));
}

describe('AcquisitionTracker', () => {
  it('sends the landing campaign once after sign-up when analytics are accepted', async () => {
    giveConsent(true);
    const { rerender } = render(<AcquisitionTracker />);
    expect(localStorage.getItem(TOUCH_KEY)).not.toBeNull();

    signIn(rerender);

    await waitFor(() => expect(localStorage.getItem(TOUCH_KEY)).toBeNull());
    expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1);
    expect(mocks.recordFirstTouch).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'linkedin', campaign: 'oct', landingPath: '/es' }),
    );
  });

  it('stores and sends nothing without analytics consent', async () => {
    const { rerender } = render(<AcquisitionTracker />);
    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();

    act(() => giveConsent(false));
    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();

    signIn(rerender);

    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();
    expect(mocks.recordFirstTouch).not.toHaveBeenCalled();
  });

  it('sends the touch age next to capturedAt, so the server needs no clock of ours', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000_000_000);
    giveConsent(true);
    storeTouch({ touch: { source: 'newsletter' }, capturedAt: 1_000_000_000_000 - 90_000 });
    const { rerender } = render(<AcquisitionTracker />);

    signIn(rerender);

    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1));
    expect(mocks.recordFirstTouch).toHaveBeenCalledWith({
      source: 'newsletter',
      capturedAt: 1_000_000_000_000 - 90_000,
      ageMs: 90_000,
    });
  });

  it('sends only the normalized touch fields of a tampered stored value', async () => {
    giveConsent(true);
    storeTouch({ touch: { source: ' LinkedIn ', email: 'ana@test.com', clickIdType: 'evil' }, capturedAt: Date.now() });
    const { rerender } = render(<AcquisitionTracker />);

    signIn(rerender);

    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1));
    const [args] = mocks.recordFirstTouch.mock.calls[0];
    expect(Object.keys(args).sort()).toEqual(['ageMs', 'capturedAt', 'source']);
    expect(args.source).toBe('linkedin');
  });

  it.each([
    ['a non-numeric capturedAt', { touch: { source: 'linkedin' }, capturedAt: 'yesterday' }],
    ['a touch older than 30 days', { touch: { source: 'linkedin' }, capturedAt: Date.now() - 31 * DAY_MS }],
    ['corrupt JSON', '{"touch":'],
  ])('drops a stored touch with %s instead of sending it', async (_case, value) => {
    window.history.replaceState(null, '', '/es');
    giveConsent(true);
    storeTouch(value);
    const { rerender } = render(<AcquisitionTracker />);

    signIn(rerender);

    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();
    expect(mocks.recordFirstTouch).not.toHaveBeenCalled();
  });

  it.each(['stale', 'too_late', 'already_recorded'])('treats the %s answer as final', async (answer) => {
    mocks.recordFirstTouch.mockResolvedValue(answer);
    giveConsent(true);
    const { rerender } = render(<AcquisitionTracker />);

    signIn(rerender);

    await waitFor(() => expect(localStorage.getItem(TOUCH_KEY)).toBeNull());
  });

  it('drops a touch the server deliberately rejects instead of retrying it on every load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.recordFirstTouch.mockRejectedValue(new ConvexError('INVALID_CAPTURED_AT'));
    giveConsent(true);
    const { rerender, unmount } = render(<AcquisitionTracker />);

    signIn(rerender);

    await waitFor(() => expect(localStorage.getItem(TOUCH_KEY)).toBeNull());
    expect(warn).toHaveBeenCalled();
    act(() => giveConsent(true));
    rerender(<AcquisitionTracker />);
    // The next page load (no campaign in its URL) has nothing left to send.
    unmount();
    await newPageLoad();
    window.history.replaceState(null, '', '/es/precios');
    render(<AcquisitionTracker />);
    expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1);
  });

  it('keeps the touch for a later page load when the call fails for another reason (older backend)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.recordFirstTouch.mockRejectedValueOnce(
      new Error('ArgumentValidationError: Object contains extra field `ageMs`'),
    );
    giveConsent(true);
    const { rerender, unmount } = render(<AcquisitionTracker />);

    signIn(rerender);

    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(JSON.parse(localStorage.getItem(TOUCH_KEY)!).touch).toMatchObject({ source: 'linkedin' });
    // Not again on the same page load...
    act(() => giveConsent(true));
    rerender(<AcquisitionTracker />);
    expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1);

    // ...but on the next one.
    unmount();
    await newPageLoad();
    window.history.replaceState(null, '', '/es/precios');
    render(<AcquisitionTracker />);
    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(localStorage.getItem(TOUCH_KEY)).toBeNull());
  });

  it('keeps the touch when the session expired while sending (Not authenticated)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.recordFirstTouch.mockRejectedValueOnce(new ConvexError('Not authenticated'));
    giveConsent(true);
    const { rerender } = render(<AcquisitionTracker />);

    signIn(rerender);

    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(localStorage.getItem('toptech-acquisition-attempts')).toBe('1'));
    expect(JSON.parse(localStorage.getItem(TOUCH_KEY)!).touch).toMatchObject({ source: 'linkedin' });
  });

  it('drops the touch after five failed page loads instead of retrying for weeks', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.recordFirstTouch.mockRejectedValue(new Error('ArgumentValidationError'));
    giveConsent(true);
    for (let load = 1; load <= 5; load += 1) {
      const { rerender, unmount } = render(<AcquisitionTracker />);
      signIn(rerender);
      await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(load));
      await waitFor(() =>
        expect(localStorage.getItem('toptech-acquisition-attempts')).toBe(load < 5 ? String(load) : null),
      );
      unmount();
      await newPageLoad();
      mocks.current = { isAuthenticated: false, user: null };
      window.history.replaceState(null, '', '/es/precios');
    }
    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();
  });

  it('tries to forget again on the next page load when the forget call failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.forgetFirstTouch.mockRejectedValueOnce(new Error('offline'));
    giveConsent(false);
    const { rerender, unmount } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(sessionStorage.getItem('toptech-acquisition-forgotten')).toBeNull());

    unmount();
    await newPageLoad();
    render(<AcquisitionTracker />);

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(2));
  });

  it('forgets on withdrawal after analytics were granted in another tab', async () => {
    giveConsent(false);
    const { rerender, unmount } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));
    unmount();
    await newPageLoad();

    // Another tab grants analytics: only localStorage changes here, no event.
    const granted = { essential: true, analytics: true, preferences: false, timestamp: Date.now() };
    localStorage.setItem(CONSENT_KEY, JSON.stringify(granted));
    const second = render(<AcquisitionTracker />);
    second.rerender(<AcquisitionTracker />);
    act(() => giveConsent(false));

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(2));
  });

  it('forgets on a withdrawal in this tab after a grant in another tab, without a reload', async () => {
    giveConsent(false);
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));

    // Another tab grants analytics: this tab sees no event and does not re-render.
    const granted = { essential: true, analytics: true, preferences: false, timestamp: Date.now() };
    localStorage.setItem(CONSENT_KEY, JSON.stringify(granted));
    act(() => giveConsent(false));

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(2));
  });

  it('counts nothing when consent was withdrawn while the send was in flight', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail: (error: Error) => void = () => {};
    mocks.recordFirstTouch.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    giveConsent(true);
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1));

    act(() => giveConsent(false));
    await act(async () => fail(new Error('offline')));

    expect(localStorage.getItem('toptech-acquisition-attempts')).toBeNull();
    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();
  });

  it('asks the server to forget the touch when a signed-in visitor withdraws analytics consent', async () => {
    giveConsent(true);
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1));
    expect(mocks.forgetFirstTouch).not.toHaveBeenCalled();

    act(() => giveConsent(false));

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));
    expect(mocks.forgetFirstTouch).toHaveBeenCalledWith({});
  });

  it('forgets once per browser session when a signed-in visitor already declined analytics', async () => {
    giveConsent(false);
    const { rerender, unmount } = render(<AcquisitionTracker />);
    signIn(rerender);

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));
    rerender(<AcquisitionTracker />);
    // A new page load in the same browser session does not ask again (an
    // explicit new withdrawal does: see the other-tab tests).
    unmount();
    await newPageLoad();
    render(<AcquisitionTracker />);
    expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sessionStorage)).not.toContain('linkedin');
  });

  it('forgets again after analytics were granted and declined in the same session', async () => {
    giveConsent(false);
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));

    act(() => giveConsent(true));
    act(() => giveConsent(false));

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(2));
  });

  it('forgets for another account signing in during the same session', async () => {
    giveConsent(false);
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(1));

    mocks.current = { isAuthenticated: true, user: { _id: 'user_2' } };
    rerender(<AcquisitionTracker />);

    await waitFor(() => expect(mocks.forgetFirstTouch).toHaveBeenCalledTimes(2));
  });

  it('forgets nothing before the visitor answers the cookie banner or signs in', () => {
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    expect(mocks.forgetFirstTouch).not.toHaveBeenCalled();

    mocks.current = { isAuthenticated: false, user: null };
    rerender(<AcquisitionTracker />);
    act(() => giveConsent(false));
    expect(mocks.forgetFirstTouch).not.toHaveBeenCalled();
  });

  it('reads the landing URL the page loaded with, even after a tap navigated before hydration', async () => {
    window.history.replaceState(null, '', '/es/precios');
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { name: `${window.location.origin}/es?utm_source=instagram&utm_campaign=nov` } as PerformanceEntry,
    ]);
    giveConsent(true);

    render(<AcquisitionTracker />);

    expect(JSON.parse(localStorage.getItem(TOUCH_KEY)!).touch).toEqual({
      source: 'instagram',
      campaign: 'nov',
      landingPath: '/es',
    });
  });

  it('removes the OAuth return marker from the address bar', () => {
    window.history.replaceState(null, '', '/auth/signup?auth_return=1&utm_source=linkedin');

    render(<AcquisitionTracker />);

    expect(window.location.search).toBe('?utm_source=linkedin');
  });

  it('sends the campaign when consent is given after signing in on the same page', async () => {
    const { rerender } = render(<AcquisitionTracker />);
    signIn(rerender);
    expect(mocks.recordFirstTouch).not.toHaveBeenCalled();

    act(() => giveConsent(true));

    await waitFor(() => expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1));
  });

  it('keeps the campaign when consent comes after landing and forgets it when consent is withdrawn', () => {
    render(<AcquisitionTracker />);
    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();

    act(() => giveConsent(true));
    expect(JSON.parse(localStorage.getItem(TOUCH_KEY)!).touch).toMatchObject({ source: 'linkedin' });

    act(() => giveConsent(false));
    expect(localStorage.getItem(TOUCH_KEY)).toBeNull();
  });

  // Crossing route groups remounts the site-wide extras within the same page load.
  it('does not retry a failed send when it remounts on the same page load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.recordFirstTouch.mockRejectedValueOnce(new Error('ArgumentValidationError'));
    giveConsent(true);
    const { rerender, unmount } = render(<AcquisitionTracker />);
    signIn(rerender);
    await waitFor(() => expect(warn).toHaveBeenCalled());
    unmount();

    render(<AcquisitionTracker />);
    await waitFor(() => expect(localStorage.getItem('toptech-acquisition-attempts')).toBe('1'));
    expect(mocks.recordFirstTouch).toHaveBeenCalledTimes(1);
  });

  it('reads the landing campaign once per page load, not again on a remount', async () => {
    giveConsent(true);
    const first = render(<AcquisitionTracker />);
    await waitFor(() => expect(localStorage.getItem(TOUCH_KEY)).not.toBeNull());
    const capturedAt = JSON.parse(localStorage.getItem(TOUCH_KEY)!).capturedAt;
    first.unmount();
    vi.spyOn(Date, 'now').mockReturnValue(capturedAt + DAY_MS);
    render(<AcquisitionTracker />);
    expect(JSON.parse(localStorage.getItem(TOUCH_KEY)!).capturedAt).toBe(capturedAt);
  });
});
