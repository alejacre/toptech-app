import { v, type VLiteral } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { bumpDailyCounter } from './dailyCounter';
import { FUNNEL_FEATURES, type FunnelFeature } from './features';

export { FUNNEL_FEATURES };

export const FUNNEL_EVENTS = ['started', 'completed', 'error'] as const;
type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

export const funnelFeatureValidator = v.union(
  ...(FUNNEL_FEATURES.map((feature) => v.literal(feature)) as [VLiteral<FunnelFeature>, ...VLiteral<FunnelFeature>[]]),
);
export const funnelEventValidator = v.union(
  ...(FUNNEL_EVENTS.map((event) => v.literal(event)) as [VLiteral<FunnelEvent>, ...VLiteral<FunnelEvent>[]]),
);

/** Whether an event is one of the admin funnel's counters (tool started/completed/error). */
export function isCountedFeatureEvent(feature: string, event: string): boolean {
  return (
    (FUNNEL_FEATURES as readonly string[]).includes(feature) && (FUNNEL_EVENTS as readonly string[]).includes(event)
  );
}

/**
 * The one writer of `featureEvents`. Funnel events also bump the anonymous
 * daily counter the admin funnel reads; other features (job search) only
 * keep the row. `metadata` must already be sanitized by the caller.
 */
export async function recordFeatureEvent(
  ctx: Pick<MutationCtx, 'db'>,
  row: { userId: Id<'users'>; feature: string; event: string; source?: 'web' | 'mcp'; metadata?: string },
): Promise<void> {
  const createdAt = Date.now();
  await ctx.db.insert('featureEvents', { ...row, createdAt });
  if (isCountedFeatureEvent(row.feature, row.event)) {
    await bumpDailyCounter(ctx, 'featureEventDailyCounts', { feature: row.feature, event: row.event }, createdAt);
  }
}
