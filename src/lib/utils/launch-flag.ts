/**
 * Two-phase rollout gate for a `NEXT_PUBLIC_*_ENABLED` flag
 * (tests/unit/lib/utils): when set, `"true"` turns the feature on
 * and anything else off; unset, it is on in Vercel previews and `next dev` only,
 * so production stays off until the flag is set there.
 *
 * Callers pass `process.env.NEXT_PUBLIC_…` written out in full: Next.js inlines
 * public variables only where the literal name appears.
 */
export function launchFlag(
  value: string | undefined,
  env: { vercelEnv?: string; nodeEnv?: string } = {
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV,
    nodeEnv: process.env.NODE_ENV,
  },
): boolean {
  if (value !== undefined && value !== '') return value === 'true';
  return env.vercelEnv === 'preview' || (env.vercelEnv === undefined && env.nodeEnv === 'development');
}
