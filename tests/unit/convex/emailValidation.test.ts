// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { validateEmail } from '../../../convex/lib/emailValidation';

// Format, typo and test-alias checks (shared with the form) are owned by
// tests/unit/lib/email/validation.test.ts, which runs both validators.
describe('validateEmail (Convex — full including disposable)', () => {
  it('passes a real personal email', () => {
    expect(validateEmail('alex@gmail.com')).toEqual({ ok: true });
  });

  it('rejects disposable providers', () => {
    expect(validateEmail('jane.placeholder@mailinator.com')).toEqual({
      ok: false,
      code: 'DISPOSABLE_PROVIDER',
    });
  });

  it('rejects 10minutemail', () => {
    expect(validateEmail('jane.placeholder@10minutemail.com')).toEqual({
      ok: false,
      code: 'DISPOSABLE_PROVIDER',
    });
  });

  it('rejects alternate-TLD siblings of known disposable domains (base-name match)', () => {
    // mailinator.com is listed; mailinator.ne is not but shares base name
    expect(validateEmail('jane.placeholder@mailinator.ne')).toEqual({
      ok: false,
      code: 'DISPOSABLE_PROVIDER',
    });
  });

  it('rejects gibberish local parts', () => {
    expect(validateEmail('jgrktzveewebqgdsvf@microsoft.com')).toEqual({
      ok: false,
      code: 'GIBBERISH_LOCAL',
    });
  });

  it('does not false-positive on real names', () => {
    expect(validateEmail('laura.martinez.ruiz@gmail.com')).toEqual({ ok: true });
    expect(validateEmail('christopherjones@gmail.com')).toEqual({ ok: true });
    expect(validateEmail('alex@gmail.com')).toEqual({ ok: true });
  });
});
