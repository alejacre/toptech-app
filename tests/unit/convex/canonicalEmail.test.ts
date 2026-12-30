// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { canonicalEmail, normalizeEmail } from '../../../convex/lib/utils';

describe('canonicalEmail', () => {
  it('strips +tag sub-addressing', () => {
    expect(canonicalEmail('foo+bar@gmail.com')).toBe('foo@gmail.com');
  });

  it('leaves plain addresses unchanged', () => {
    expect(canonicalEmail('foo@gmail.com')).toBe('foo@gmail.com');
  });

  it('preserves dots in the local part', () => {
    expect(canonicalEmail('foo.bar+x@outlook.com')).toBe('foo.bar@outlook.com');
  });

  it('lowercases and trims before stripping', () => {
    expect(canonicalEmail(' Foo+x@Gmail.com ')).toBe('foo@gmail.com');
  });

  it('returns normalized value when no @ sign (defensive)', () => {
    expect(canonicalEmail('not-an-email')).toBe(normalizeEmail('not-an-email'));
  });

  it('strips only the first + segment, keeping the rest as part of the tag', () => {
    expect(canonicalEmail('name+one+two@example.com')).toBe('name@example.com');
  });
});
