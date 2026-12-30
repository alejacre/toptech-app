// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { emailVerifiedClaim } from '../../../convex/lib/emailVerifiedClaim';

describe('emailVerifiedClaim', () => {
  it('accepts only boolean true by default (Google)', () => {
    expect([true, 'true', 1, 'yes', undefined].map((v) => emailVerifiedClaim(v))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it('also accepts "true" for providers that send string booleans (Apple, LinkedIn)', () => {
    const lenient = (v: unknown) => emailVerifiedClaim(v, { stringBooleans: true });
    expect([true, 'true', 'TRUE', false, 'false'].map(lenient)).toEqual([true, true, false, false, false]);
  });
});
