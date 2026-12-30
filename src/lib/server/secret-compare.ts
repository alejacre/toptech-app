import { timingSafeEqual } from 'crypto';

/**
 * Constant-time secret comparison for Node route handlers. False when either
 * side is empty or the lengths differ, so callers never branch on a partial
 * match. Use for bearer tokens, admin keys, and hash-vs-hash checks.
 */
export function secretMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
