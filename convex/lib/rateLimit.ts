import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** Per-user ceiling for client analytics events (featureEvents, jobSearchEvents). */
export const CLIENT_EVENT_LIMIT = { windowMs: 60 * 60 * 1000, maxRequests: 120 } as const;

/**
 * Longest window any counter on `ipRateLimits` may use: `ipRateLimit.cleanupExpired`
 * prunes rows older than this (plus a margin), so a longer window would lose its
 * count mid-window. `consumeWindow` refuses to run with a longer one.
 */
export const MAX_RATE_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
}

/**
 * The one fixed-window counter on the shared `ipRateLimits` table. `key` is an
 * IP for the Next.js bridge or a namespaced id (`mcp-user:<id>`, `user:<id>`,
 * `featureEvents:<id>`, `reader:<id>`, ...). The window is `[windowStart,
 * windowStart + windowMs)`; an expired one is reset in place, so a rollover
 * burst serializes on one row. `amount` is added only when the total stays
 * within `limit`: a refused request is never recorded.
 */
export async function consumeWindow(ctx: Pick<MutationCtx, 'db'>, args: WindowArgs): Promise<RateLimitResult> {
  const existing = await ctx.db
    .query('ipRateLimits')
    .withIndex('by_ip_endpoint', (q) => q.eq('ip', args.key).eq('endpoint', args.endpoint))
    .first();
  return consumeWindowRow(ctx, existing, args);
}

interface WindowArgs {
  key: string;
  endpoint: string;
  amount?: number;
  limit: number;
  windowMs: number;
}

type WindowRow = Pick<Doc<'ipRateLimits'>, 'count' | 'windowStart'>;

function isOpen(row: WindowRow, windowMs: number, now: number): boolean {
  return now < row.windowStart + windowMs;
}

/** What a counter row still counts at `now`: its count while its window is open, 0 once it has expired. */
export function openWindowCount(row: WindowRow | null | undefined, windowMs: number, now: number): number {
  return row && isOpen(row, windowMs, now) ? row.count : 0;
}

/** `consumeWindow` on the counter row the caller already read (`null` when there is none). */
export async function consumeWindowRow(
  ctx: Pick<MutationCtx, 'db'>,
  existing: Doc<'ipRateLimits'> | null,
  { key, endpoint, amount = 1, limit, windowMs }: WindowArgs,
): Promise<RateLimitResult> {
  if (!(windowMs > 0 && windowMs <= MAX_RATE_LIMIT_WINDOW_MS)) {
    throw new Error(`Rate-limit window ${windowMs} ms is outside (0, ${MAX_RATE_LIMIT_WINDOW_MS}] ms`);
  }
  const now = Date.now();
  const used = openWindowCount(existing, windowMs, now);
  const windowStart = existing && isOpen(existing, windowMs, now) ? existing.windowStart : now;
  const resetTime = windowStart + windowMs;
  if (used + amount > limit) return { allowed: false, remaining: Math.max(0, limit - used), resetTime };

  if (!existing) {
    await ctx.db.insert('ipRateLimits', { ip: key, endpoint, count: amount, windowStart });
  } else {
    await ctx.db.patch(existing._id, { count: used + amount, windowStart });
  }
  return { allowed: true, remaining: limit - used - amount, resetTime };
}

/** `consumeWindow` for one request, in the bridge's `maxRequests` vocabulary. */
export function consumeRateLimit(
  ctx: Pick<MutationCtx, 'db'>,
  { key, endpoint, windowMs, maxRequests }: { key: string; endpoint: string; windowMs: number; maxRequests: number },
): Promise<RateLimitResult> {
  return consumeWindow(ctx, { key, endpoint, limit: maxRequests, windowMs });
}
