import { mutation } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import { v, type VLiteral } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { CLIENT_EVENT_LIMIT, consumeRateLimit } from './lib/rateLimit';
import { recordFeatureEvent } from './lib/featureEvents';

/**
 * Job-search v2 product events, persisted to `featureEvents` (feature
 * `jobSearch`) so funnels work without PostHog consent. Names and properties
 * are enumerated: no ids, company names, free text or other career data.
 *
 * The only events a browser may record. The rest (status changes, goals,
 * streaks, sessions, links, completions) are recorded by the mutation where
 * they happen, so a client cannot fake them into the funnels.
 */
const CLIENT_EVENTS = [
  'next_action_shown',
  'next_action_clicked',
  'badge_viewed',
  'paywall_viewed',
  'upgrade_started',
] as const;
/** Recorded only by the mutation where they happen. */
type ServerEvent =
  | 'next_action_completed'
  | 'tool_run_linked_to_application'
  | 'application_status_changed'
  | 'weekly_plan_goal_completed'
  | 'streak_week_kept'
  | 'session_requested';

type ClientEvent = (typeof CLIENT_EVENTS)[number];
export type JobSearchEvent = ClientEvent | ServerEvent;

const clientJobSearchEventValidator = v.union(
  ...(CLIENT_EVENTS.map((event) => v.literal(event)) as [VLiteral<ClientEvent>, ...VLiteral<ClientEvent>[]]),
);

/** Property names an event may carry; values are short enumerated tokens or numbers. */
const ALLOWED_PROPS = new Set([
  'kind',
  'feature',
  'source',
  'from',
  'to',
  'goal',
  'weeks',
  'badge',
  'plan',
  'location',
  'surface',
  'count',
]);
const TOKEN = /^[a-zA-Z0-9_-]{1,40}$/;
const MAX_PROPS = 6;

export type JobSearchEventProps = Record<string, string | number | boolean>;

/** Drops anything outside the allowlist; returns null when nothing safe is left. */
export function sanitizeEventProps(props: Record<string, unknown> | undefined): JobSearchEventProps | null {
  if (!props) return null;
  const clean: JobSearchEventProps = {};
  for (const [key, value] of Object.entries(props)) {
    if (!ALLOWED_PROPS.has(key) || Object.keys(clean).length >= MAX_PROPS) continue;
    if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value;
    else if (typeof value === 'boolean') clean[key] = value;
    else if (typeof value === 'string' && TOKEN.test(value)) clean[key] = value;
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

/** Server-side recording, used by mutations where the event actually happens. */
export async function recordJobSearchEvent(
  ctx: MutationCtx,
  userId: Id<'users'>,
  event: JobSearchEvent,
  props?: Record<string, unknown>,
): Promise<void> {
  const clean = sanitizeEventProps(props);
  await recordFeatureEvent(ctx, {
    userId,
    feature: 'jobSearch',
    event,
    metadata: clean ? JSON.stringify(clean) : undefined,
  });
}

/** Client-side events (shown/clicked/viewed); authenticated, enumerated, size-capped, per-user capped. */
export const track = mutation({
  args: {
    event: clientJobSearchEventValidator,
    props: v.optional(v.record(v.string(), v.union(v.string(), v.number(), v.boolean()))),
  },
  returns: v.null(),
  handler: async (ctx, { event, props }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const limit = await consumeRateLimit(ctx, {
      key: `jobSearchEvents:${userId}`,
      endpoint: 'jobSearchEvents.track',
      ...CLIENT_EVENT_LIMIT,
    });
    if (!limit.allowed) return null;
    await recordJobSearchEvent(ctx, userId, event, props);
    return null;
  },
});
