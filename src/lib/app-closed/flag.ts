/**
 * The "TŌPTĒCH is closed" switch: `NEXT_PUBLIC_APP_CLOSED=true` keeps only the
 * home page (a goodbye with the link to the public code), the legal pages,
 * sign-in for existing accounts, so people can export or delete their data, and
 * the admin.
 *
 * Same name in both environments. Vercel inlines it at build time, so changing
 * it needs a redeploy that rebuilds; Convex reads it per call. Paid AI is
 * stopped separately by `AI_DISABLED` (`src/lib/ai/kill-switch.ts`).
 *
 * No imports: Convex and the browser both bundle it.
 */
export function isAppClosed(): boolean {
  return process.env.NEXT_PUBLIC_APP_CLOSED === 'true';
}
