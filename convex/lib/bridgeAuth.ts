import { ConvexError } from 'convex/values';

/**
 * Shared-secret gate for public Convex functions that must only be callable
 * from our own Next.js server (the "server bridge"): rate limiting, Stripe
 * webhook processing, resource downloads. Convex functions cannot be internal*
 * here because ConvexHttpClient in the Next.js routes can only call public
 * functions, so the secret is what keeps browsers out.
 *
 * Fails closed: a missing secret rejects every call rather than silently
 * accepting unauthenticated writes. A second, previous value is accepted so the
 * secret can rotate without downtime.
 */
export function requireBridgeSecret(provided: string | undefined): void {
  const expected = process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  if (!expected) {
    throw new ConvexError(
      'STRIPE_WEBHOOK_BRIDGE_SECRET is not configured in the Convex env  -  refusing server-bridge call.',
    );
  }
  const previous = process.env.STRIPE_WEBHOOK_BRIDGE_SECRET_PREVIOUS;
  const matches = (secret: string) => timingSafeEqual(provided ?? '', secret);
  if (!provided || !(matches(expected) || (previous && matches(previous)))) {
    throw new ConvexError('Unauthorized server-bridge call');
  }
}

/**
 * Constant-time string comparison (no Node crypto in the Convex runtime).
 * Compares over the longer length so timing does not leak prefix matches.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  let diff = aBytes.length ^ bBytes.length;
  const len = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < len; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}
