import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const clarity = vi.hoisted(() => ({ init: vi.fn(), consent: vi.fn() }));
vi.mock('@microsoft/clarity', () => ({ default: clarity }));

const CONSENT_KEY = 'toptech-cookie-consent';
let ClarityScript: typeof import('@/components/shared/clarity-script').ClarityScript;

function setConsent(analytics: boolean): void {
  const consent = { essential: true, analytics, preferences: false, timestamp: Date.now() };
  localStorage.setItem(CONSENT_KEY, JSON.stringify(consent));
  window.dispatchEvent(new CustomEvent('cookie-consent-changed', { detail: consent }));
}

beforeEach(async () => {
  vi.stubEnv('NEXT_PUBLIC_CLARITY_ID', 'clarity-test');
  localStorage.clear();
  clarity.init.mockReset();
  clarity.consent.mockReset();
  // Each test is a fresh page load.
  vi.resetModules();
  ({ ClarityScript } = await import('@/components/shared/clarity-script'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe('ClarityScript', () => {
  it('starts Clarity once with analytics consent', () => {
    setConsent(true);
    render(<ClarityScript />);
    expect(clarity.init).toHaveBeenCalledWith('clarity-test');
    expect(clarity.consent).toHaveBeenLastCalledWith(true);
  });

  it('waits for consent and withdraws it when revoked', () => {
    render(<ClarityScript />);
    expect(clarity.init).not.toHaveBeenCalled();
    act(() => setConsent(true));
    expect(clarity.init).toHaveBeenCalledTimes(1);
    act(() => setConsent(false));
    expect(clarity.consent).toHaveBeenLastCalledWith(false);
  });

  // Crossing route groups remounts the site-wide extras within the same page load.
  it('does not start Clarity again when it remounts on the same page load', () => {
    setConsent(true);
    render(<ClarityScript />).unmount();
    render(<ClarityScript />);
    expect(clarity.init).toHaveBeenCalledTimes(1);
    expect(clarity.consent).toHaveBeenLastCalledWith(true);
  });
});
