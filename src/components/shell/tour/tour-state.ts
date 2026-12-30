'use client';

import { useSyncExternalStore } from 'react';
import { setTourOverlayOpen } from '@/lib/first-visit-overlays';
import { APP_TOUR_STEPS, tourVersion, type TourStep } from './tour-steps';

// Which steps a user sees, what they already saw, and the tour open right now.
// A step's `since` is the tour version that introduced it. A user who finished or hid an
// older version sees only the steps added after it ("What's new").

type TourMode = 'welcome' | 'whats-new';

export type TourOutcome = 'finished' | 'skipped' | 'dont-show-again';

export interface TourPlan {
  mode: TourMode;
  /** Opened on demand (a tour button) rather than automatically. */
  manual: boolean;
  steps: readonly TourStep[];
}

/**
 * The tour to open automatically: every step for a user who never saw it, only the steps
 * added since for a user who saw an older version, and null when up to date.
 */
export function planAutomaticTour(seenVersion: number, steps: readonly TourStep[]): TourPlan | null {
  if (seenVersion <= 0) return steps.length > 0 ? { mode: 'welcome', manual: false, steps } : null;
  const added = steps.filter((step) => step.since > seenVersion);
  return added.length > 0 ? { mode: 'whats-new', manual: false, steps: added } : null;
}

/** The whole tour, as replayed with a tour button. */
function planFullTour(steps: readonly TourStep[]): TourPlan {
  return { mode: 'welcome', manual: true, steps };
}

// Last version finished or hidden with "Don't show again", per user, in localStorage;
// "Skip" hides the automatic tour for the browser session only. Storage can be
// unavailable (private mode, quota): the tour then shows again next visit. The `app`
// segment is part of the keys users already have stored.
const seenKey = (userId: string) => `toptech-tour:app:${userId}`;
const SNOOZE_KEY = 'toptech-tour-snoozed:app';

export function readSeenVersion(userId: string): number {
  try {
    const seen = Number.parseInt(localStorage.getItem(seenKey(userId)) ?? '', 10);
    return Number.isFinite(seen) && seen > 0 ? seen : 0;
  } catch {
    return 0;
  }
}

export function isTourSnoozed(): boolean {
  try {
    return sessionStorage.getItem(SNOOZE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Finishing or "Don't show again" marks the tour's current version seen; skipping an
 * automatic tour hides it for the session. Skipping a replay the user asked for changes
 * nothing.
 */
export function recordTourOutcome(userId: string, plan: Pick<TourPlan, 'manual'>, outcome: TourOutcome): void {
  try {
    if (outcome !== 'skipped') localStorage.setItem(seenKey(userId), String(tourVersion(APP_TOUR_STEPS)));
    else if (!plan.manual) sessionStorage.setItem(SNOOZE_KEY, '1');
  } catch {
    /* storage unavailable */
  }
}

export interface OpenTour {
  /** New for every opened plan, so the overlay restarts at step one. */
  id: number;
  userId: string;
  plan: TourPlan;
}

// The open tour lives outside React so the tour buttons and the start screen can open the
// overlay the shell renders.
let openTour: OpenTour | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function setOpenTour(next: OpenTour | null) {
  openTour = next;
  setTourOverlayOpen(next !== null);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOpenTour(): OpenTour | null {
  return useSyncExternalStore(
    subscribe,
    () => openTour,
    () => null,
  );
}

/** Replays the whole tour. */
export function startTour(userId: string): void {
  setOpenTour({ id: ++lastId, userId, plan: planFullTour(APP_TOUR_STEPS) });
}

/** Opens the tour by itself for new users and for new steps, unless already handled. */
export function startAutomaticTour(userId: string): void {
  if (openTour || isTourSnoozed()) return;
  const plan = planAutomaticTour(readSeenVersion(userId), APP_TOUR_STEPS);
  if (plan) setOpenTour({ id: ++lastId, userId, plan });
}

export function closeTour(outcome: TourOutcome): void {
  if (!openTour) return;
  recordTourOutcome(openTour.userId, openTour.plan, outcome);
  setOpenTour(null);
}

/** Closes the tour when the user leaves its page, without recording anything. */
export function dismissTour(): void {
  setOpenTour(null);
}
