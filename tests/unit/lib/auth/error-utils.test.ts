// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  parseAuthError,
  isVerificationError,
  isInvalidCodeError,
  isAccountExistsError,
  isInvalidCredentialsError,
  isEmailAlreadyInUseError,
  isAuthEmailRateLimitedError,
  parseEmailRejectedReason,
} from '@/lib/auth/error-utils';

describe('parseAuthError', () => {
  it('lowercases Error messages', () => {
    expect(parseAuthError(new Error('Invalid Password'))).toBe('invalid password');
  });

  it('returns empty string for non-Error values', () => {
    expect(parseAuthError('boom')).toBe('');
    expect(parseAuthError(null)).toBe('');
  });
});

describe('auth error classifiers', () => {
  it('detects verification errors', () => {
    expect(isVerificationError('email-verification required')).toBe(true);
    expect(isVerificationError('could not verify account')).toBe(true);
    expect(isVerificationError('wrong password')).toBe(false);
  });

  it('detects invalid/expired code errors', () => {
    expect(isInvalidCodeError('code expired')).toBe(true);
    expect(isInvalidCodeError('invalid code')).toBe(true);
    expect(isInvalidCodeError('all good')).toBe(false);
  });

  it('detects account-exists errors', () => {
    expect(isAccountExistsError('account already exists')).toBe(true);
    expect(isAccountExistsError('already registered')).toBe(true);
    expect(isAccountExistsError('not found')).toBe(false);
  });

  it('detects invalid-credentials errors', () => {
    expect(isInvalidCredentialsError('incorrect password')).toBe(true);
    expect(isInvalidCredentialsError('invalid credentials')).toBe(true);
    expect(isInvalidCredentialsError('server error')).toBe(false);
  });

  it('detects email-already-in-use code', () => {
    expect(isEmailAlreadyInUseError('email_already_in_use')).toBe(true);
    expect(isEmailAlreadyInUseError('other')).toBe(false);
  });

  it('detects the auth email throttle from the proxy or a direct Convex error', () => {
    expect(isAuthEmailRateLimitedError(parseAuthError(new Error('AUTH_EMAIL_RATE_LIMITED')))).toBe(true);
    expect(
      isAuthEmailRateLimitedError(
        parseAuthError(new Error('[Request ID: 1] Server Error Uncaught ConvexError: AUTH_EMAIL_RATE_LIMITED')),
      ),
    ).toBe(true);
    expect(isAuthEmailRateLimitedError('invalid code')).toBe(false);
  });
});

describe('parseEmailRejectedReason', () => {
  it('extracts each rejection code from serialized ConvexError messages', () => {
    for (const code of ['INVALID_FORMAT', 'TYPO_DOMAIN', 'DISPOSABLE_PROVIDER', 'TEST_ALIAS', 'GIBBERISH_LOCAL']) {
      expect(parseEmailRejectedReason(`ConvexError: {"code":"EMAIL_REJECTED","reason":"${code}"}`)).toBe(code);
    }
  });

  it('returns null when the message is not an EMAIL_REJECTED error', () => {
    expect(parseEmailRejectedReason('some other error')).toBeNull();
  });

  it('returns null when EMAIL_REJECTED has no known reason code', () => {
    expect(parseEmailRejectedReason('EMAIL_REJECTED: {"reason":"UNKNOWN"}')).toBeNull();
  });
});
