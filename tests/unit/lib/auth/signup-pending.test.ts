import { beforeEach, describe, expect, it } from 'vitest';
import { markSignupPending, takePendingSignup } from '@/lib/auth/signup-pending';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 28, 12);

describe('takePendingSignup', () => {
  beforeEach(() => localStorage.clear());

  it('reports a sign-up hours later, once, for the account created with it', () => {
    markSignupPending('google', NOW - 5 * HOUR);
    expect(takePendingSignup(NOW - 5 * HOUR + 1000, NOW)).toBe('google');
    expect(takePendingSignup(NOW - 5 * HOUR + 1000, NOW)).toBeNull();
  });

  it('counts a password account created just before the marker', () => {
    markSignupPending('password', NOW - HOUR);
    expect(takePendingSignup(NOW - HOUR - 5000, NOW)).toBe('password');
  });

  it('forgets a marker older than a day', () => {
    markSignupPending('google', NOW - 25 * HOUR);
    expect(takePendingSignup(NOW - 25 * HOUR + 1000, NOW)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('ignores a One Tap login of an existing account and drops its marker', () => {
    markSignupPending('google_one_tap', NOW - 1000);
    expect(takePendingSignup(NOW - 400 * 24 * HOUR, NOW)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('still reports a brand-new account without a marker as unknown', () => {
    expect(takePendingSignup(NOW - 30_000, NOW)).toBe('unknown');
    expect(takePendingSignup(NOW - HOUR, NOW)).toBeNull();
  });
});
