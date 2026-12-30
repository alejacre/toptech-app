'use client';

import { useCallback } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { usePostHogCapture } from './use-posthog-capture';

export type JobSearchClientEvent =
  | 'next_action_shown'
  | 'next_action_clicked'
  | 'next_action_completed'
  | 'tool_run_linked_to_application'
  | 'application_status_changed'
  | 'weekly_plan_goal_completed'
  | 'streak_week_kept'
  | 'badge_viewed'
  | 'paywall_viewed'
  | 'upgrade_started'
  | 'session_requested'
  // The home's assistant (MCP) announcement; PostHog only, so the Convex validator stays as is.
  | 'mcp_announcement_shown'
  | 'mcp_announcement_clicked'
  | 'mcp_announcement_dismissed'
  | 'mcp_announcement_restored';

type EventProps = Record<string, string | number | boolean>;

/** Events `jobSearchEvents.track` accepts; Convex mutations record the rest themselves. */
const PERSISTED_CLIENT_EVENTS = new Set([
  'next_action_shown',
  'next_action_clicked',
  'badge_viewed',
  'paywall_viewed',
  'upgrade_started',
] as const);
type PersistedClientEvent = typeof PERSISTED_CLIENT_EVENTS extends Set<infer E> ? E : never;

function isPersistedClientEvent(event: JobSearchClientEvent): event is PersistedClientEvent {
  return (PERSISTED_CLIENT_EVENTS as Set<string>).has(event);
}

/**
 * Job-search events go to PostHog only after analytics consent and are always
 * persisted in Convex (`jobSearchEvents.track`), so funnels work without it.
 * Callers pass enumerated values only (kinds, features, statuses), never ids or
 * career text. `persist: false` is for events a Convex mutation already records.
 */
export function useJobSearchEvents() {
  const { captureEvent } = usePostHogCapture();
  const persistEvent = useMutation(api.jobSearchEvents.track);

  return useCallback(
    (event: JobSearchClientEvent, props?: EventProps, { persist = true }: { persist?: boolean } = {}) => {
      captureEvent(event, props);
      if (persist && isPersistedClientEvent(event)) persistEvent({ event, props }).catch(() => {});
    },
    [captureEvent, persistEvent],
  );
}
