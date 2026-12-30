import React from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  identify: vi.fn(),
  capture: vi.fn(),
  resetIdentity: vi.fn(),
  isCapturing: vi.fn(() => true),
  POSTHOG_READY_EVENT: 'posthog-ready',
}));
const currentUser = vi.hoisted(() => ({
  id: 'user_1',
  createdAt: 0,
  isAuthenticated: true,
  isLoading: false,
}));

vi.mock('@/lib/posthog', () => mocks);
vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({
    isAuthenticated: currentUser.isAuthenticated,
    isLoading: currentUser.isLoading,
    user: currentUser.isAuthenticated
      ? {
          _id: currentUser.id,
          email: 'ana@example.com',
          isAdmin: false,
          isTester: true,
          createdAt: currentUser.createdAt,
        }
      : null,
  }),
}));

// What it has sent lives for the page load: each test is a fresh page load.
let PostHogIdentity: typeof import('@/components/general/posthog-identity').PostHogIdentity;
import { markSignupPending } from '@/lib/auth/signup-pending';

function changeConsent(analytics: boolean) {
  mocks.isCapturing.mockReturnValue(analytics);
  act(() => {
    window.dispatchEvent(new CustomEvent('cookie-consent-changed', { detail: { essential: true, analytics } }));
  });
}

describe('PostHogIdentity', () => {
  beforeEach(async () => {
    mocks.isCapturing.mockReturnValue(true);
    currentUser.id = 'user_1';
    currentUser.createdAt = 0;
    currentUser.isAuthenticated = true;
    currentUser.isLoading = false;
    localStorage.clear();
    vi.resetModules();
    ({ PostHogIdentity } = await import('@/components/general/posthog-identity'));
  });

  it('identifies the person by account id only, never by email', () => {
    render(<PostHogIdentity />);
    expect(mocks.identify).toHaveBeenCalledWith('user_1', { is_admin: false, is_tester: true });
    expect(JSON.stringify(mocks.identify.mock.calls)).not.toContain('ana@example.com');
  });

  it('waits for analytics consent, then identifies and records a sign-up from an hour ago', () => {
    const signedUpAt = Date.now() - 60 * 60 * 1000;
    currentUser.createdAt = signedUpAt;
    markSignupPending('google', signedUpAt - 1000);
    mocks.isCapturing.mockReturnValue(false);

    render(<PostHogIdentity />);
    expect(mocks.identify).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
    // The pending sign-up survives until it can be sent.
    expect(localStorage.getItem('toptech-signup-method')).not.toBeNull();

    changeConsent(true);
    expect(mocks.identify).toHaveBeenCalledTimes(1);
    expect(mocks.capture).toHaveBeenCalledWith('signup_completed', { method: 'google', user_id: 'user_1' });
    expect(localStorage.getItem('toptech-signup-method')).toBeNull();
  });

  it('identifies once PostHog starts after this component mounted', () => {
    mocks.isCapturing.mockReturnValue(false);
    render(<PostHogIdentity />);
    expect(mocks.identify).not.toHaveBeenCalled();

    mocks.isCapturing.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('posthog-ready'));
    });
    expect(mocks.identify).toHaveBeenCalledTimes(1);
  });

  it('identifies again after consent is withdrawn and given back', () => {
    render(<PostHogIdentity />);
    expect(mocks.identify).toHaveBeenCalledTimes(1);

    changeConsent(false);
    changeConsent(true);
    expect(mocks.identify).toHaveBeenCalledTimes(2);
  });

  // Crossing route groups remounts the site-wide extras, with the session loading again.
  it('neither identifies again nor resets the person when it remounts on the same page load', () => {
    const first = render(<PostHogIdentity />);
    expect(mocks.identify).toHaveBeenCalledTimes(1);
    first.unmount();

    currentUser.isAuthenticated = false;
    currentUser.isLoading = true;
    const second = render(<PostHogIdentity />);
    expect(mocks.resetIdentity).not.toHaveBeenCalled();

    currentUser.isAuthenticated = true;
    currentUser.isLoading = false;
    second.rerender(<PostHogIdentity />);
    expect(mocks.identify).toHaveBeenCalledTimes(1);
  });

  it('resets the person once signed out for real', () => {
    const { rerender } = render(<PostHogIdentity />);
    currentUser.isAuthenticated = false;
    rerender(<PostHogIdentity />);
    expect(mocks.resetIdentity).toHaveBeenCalledTimes(1);
  });

  // Another account in the same page load (a sign-in over a session, or across a remount)
  // must not inherit the first one's PostHog person.
  it('resets the person before identifying another account', () => {
    const { rerender } = render(<PostHogIdentity />);
    expect(mocks.identify).toHaveBeenLastCalledWith('user_1', expect.anything());
    currentUser.id = 'user_2';
    rerender(<PostHogIdentity />);
    expect(mocks.resetIdentity).toHaveBeenCalledTimes(1);
    expect(mocks.resetIdentity.mock.invocationCallOrder[0]).toBeLessThan(mocks.identify.mock.invocationCallOrder[1]);
    expect(mocks.identify).toHaveBeenLastCalledWith('user_2', expect.anything());
  });
});
