import { expect } from 'vitest';

/**
 * Asserts a value is neither null nor undefined and returns it narrowed, so a
 * test can keep asserting on it without an `if` that could skip assertions.
 */
export function expectPresent<T>(value: T | null | undefined, what: string): T {
  expect(value, what).not.toBeNull();
  expect(value, what).toBeDefined();
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}
