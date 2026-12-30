import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { saveCookieConsent } from '@/lib/consent';
import { setTourOverlayOpen, useOverlayTurn } from '@/lib/first-visit-overlays';

function turns() {
  return {
    banner: renderHook(() => useOverlayTurn('cookieBanner')).result,
    tour: renderHook(() => useOverlayTurn('tour')).result,
    toast: renderHook(() => useOverlayTurn('toast')).result,
  };
}

describe('first-visit overlay order', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => act(() => setTourOverlayOpen(false)));

  it('shows the cookie banner first; the tour and toasts wait for the answer', () => {
    const { banner, tour, toast } = turns();
    expect([banner.current, tour.current, toast.current]).toEqual([true, false, false]);

    act(() => void saveCookieConsent({ essential: true, analytics: false, preferences: false }));
    expect([tour.current, toast.current]).toEqual([true, true]);
  });

  it('keeps the banner and toasts behind an open tour', () => {
    const { banner, toast } = turns();
    act(() => void saveCookieConsent({ essential: true, analytics: true, preferences: true }));
    act(() => setTourOverlayOpen(true));
    expect([banner.current, toast.current]).toEqual([false, false]);

    act(() => setTourOverlayOpen(false));
    expect([banner.current, toast.current]).toEqual([true, true]);
  });

  it('lets the assistant show before the cookie answer and hides it behind an open tour', () => {
    const assistant = renderHook(() => useOverlayTurn('assistant')).result;
    expect(assistant.current).toBe(true);

    act(() => setTourOverlayOpen(true));
    expect(assistant.current).toBe(false);
  });
});
