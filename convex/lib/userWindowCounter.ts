import type { MutationCtx } from '../_generated/server';
import { consumeWindow } from './rateLimit';

/**
 * `consumeWindow` (./rateLimit) for a per-user amount: adds `amount` only when
 * the total stays within `limit`. `adjustUserWindow` corrects a reservation
 * afterwards (e.g. the real audio length once Whisper reports it).
 */
export async function consumeUserWindow(
  ctx: MutationCtx,
  args: { key: string; endpoint: string; amount: number; limit: number; windowMs: number },
): Promise<boolean> {
  return (await consumeWindow(ctx, args)).allowed;
}

/** Add `delta` (may be negative) to the current window, never below zero. */
export async function adjustUserWindow(
  ctx: MutationCtx,
  args: { key: string; endpoint: string; delta: number },
): Promise<void> {
  const existing = await ctx.db
    .query('ipRateLimits')
    .withIndex('by_ip_endpoint', (q) => q.eq('ip', args.key).eq('endpoint', args.endpoint))
    .first();
  if (!existing) return;
  await ctx.db.patch(existing._id, { count: Math.max(0, existing.count + args.delta) });
}
