import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getCookieConsent, capture, initPostHog, setOptIn } = vi.hoisted(() => ({
  getCookieConsent: vi.fn(),
  capture: vi.fn(),
  initPostHog: vi.fn(),
  setOptIn: vi.fn(),
}));

vi.mock('@/lib/consent', () => ({
  getCookieConsent,
}));

vi.mock('@/lib/posthog', () => ({
  capture,
  initPostHog,
  setOptIn,
}));

import { usePostHogCapture } from '@/hooks/use-posthog-capture';

describe('usePostHogCapture', () => {
  beforeEach(() => {
    getCookieConsent.mockReset();
    capture.mockReset();
    initPostHog.mockReset();
    setOptIn.mockReset();
  });

  it('drops events without analytics consent', () => {
    getCookieConsent.mockReturnValue({ analytics: false });
    const { result } = renderHook(() => usePostHogCapture());

    act(() => result.current.captureEvent('onboarding_started', { source: 'new' }));

    expect(initPostHog).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('initializes PostHog before capturing the first consented event', async () => {
    getCookieConsent.mockReturnValue({ analytics: true });
    initPostHog.mockReturnValue({});
    const { result } = renderHook(() => usePostHogCapture());

    act(() => result.current.captureEvent('onboarding_started', { source: 'new' }));

    // PostHog loads with the first consented event, so the capture lands a tick later.
    await waitFor(() => expect(capture).toHaveBeenCalledOnce());
    expect(initPostHog).toHaveBeenCalledOnce();
    expect(setOptIn).toHaveBeenCalledWith(true);
    expect(capture).toHaveBeenCalledWith('onboarding_started', {
      locale: 'es',
      source: 'new',
    });
  });

  it('does not capture when PostHog is unavailable', async () => {
    getCookieConsent.mockReturnValue({ analytics: true });
    initPostHog.mockReturnValue(null);
    const { result } = renderHook(() => usePostHogCapture());

    act(() => result.current.captureEvent('onboarding_started'));

    await waitFor(() => expect(initPostHog).toHaveBeenCalledOnce());
    expect(capture).not.toHaveBeenCalled();
  });

  it('keeps the order of events sent in a row', async () => {
    getCookieConsent.mockReturnValue({ analytics: true });
    initPostHog.mockReturnValue({});
    const { result } = renderHook(() => usePostHogCapture());

    act(() => {
      result.current.captureEvent('first');
      result.current.captureCta('hero');
      result.current.captureEvent('third');
    });

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(3));
    expect(capture.mock.calls.map(([event]) => event)).toEqual(['first', 'cta_click', 'third']);
  });

  it('does not opt back in when consent is withdrawn while PostHog loads', async () => {
    getCookieConsent.mockReturnValueOnce({ analytics: true }).mockReturnValue({ analytics: false });
    initPostHog.mockReturnValue({});
    const { result } = renderHook(() => usePostHogCapture());
    getCookieConsent.mockReset().mockReturnValueOnce({ analytics: true }).mockReturnValue({ analytics: false });

    act(() => result.current.captureEvent('onboarding_started'));

    await waitFor(() => expect(getCookieConsent).toHaveBeenCalledTimes(2));
    expect(setOptIn).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
