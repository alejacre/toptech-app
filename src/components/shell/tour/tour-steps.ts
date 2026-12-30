import { PHASE_LIST, getTool, type PhaseId, type ToolId } from '@/lib/tool-catalogue';

/** The navigation marks each phase group with the phase id (`NAV_CATEGORIES`). */
function phaseAnchor(id: PhaseId): string {
  if (!PHASE_LIST.some((phase) => phase.id === id)) throw new Error(`Unknown phase ${id}`);
  return id;
}

function toolAnchor(id: ToolId): string {
  const anchor = getTool(id).tourAnchor;
  if (!anchor) throw new Error(`${id} has no tour anchor`);
  return anchor;
}

/** Values of the data-tour attributes that mark what the app tour highlights. */
export const TOUR_ANCHOR = {
  menu: 'menu',
  roadmap: 'roadmap',
  applications: 'applications',
  nextStep: 'next-step',
  // The navigation marks its phase groups and Recursos with the catalogue's anchors.
  prepare: phaseAnchor('prepare'),
  execute: phaseAnchor('execute'),
  practice: phaseAnchor('practice'),
  resources: toolAnchor('resources'),
  account: 'account',
  mcp: 'mcp',
} as const;

export interface TourStep {
  id: string;
  /** Tour version that introduced the step. */
  since: number;
  /**
   * CSS selector of the area the step highlights; the first match on screen wins. Without
   * one, or when nothing matches on screen, the step shows centred with no highlight.
   */
  target?: string;
}

// Sidebar steps fall back to the mobile menu button, the only visible part of the
// navigation on small screens.
const anchor = (...names: string[]) => names.map((name) => `[data-tour="${name}"]`).join(', ');

// To announce a new feature, append a step whose `since` is one higher than the tour's
// current maximum: users who already saw the tour get a short "What's new" with only
// that step, and new users see it in order with the rest.

/** Steps of the app's only guided tour, opened on the start screen (Tu búsqueda). */
export const APP_TOUR_STEPS: readonly TourStep[] = [
  { id: 'welcome', since: 1 },
  { id: 'roadmap', since: 1, target: anchor(TOUR_ANCHOR.roadmap, TOUR_ANCHOR.menu) },
  { id: 'nextStep', since: 1, target: anchor(TOUR_ANCHOR.nextStep) },
  { id: 'applications', since: 2, target: anchor(TOUR_ANCHOR.applications, TOUR_ANCHOR.menu) },
  { id: 'prepare', since: 1, target: anchor(TOUR_ANCHOR.prepare, TOUR_ANCHOR.menu) },
  { id: 'execute', since: 1, target: anchor(TOUR_ANCHOR.execute, TOUR_ANCHOR.menu) },
  { id: 'practice', since: 1, target: anchor(TOUR_ANCHOR.practice, TOUR_ANCHOR.menu) },
  { id: 'resources', since: 1, target: anchor(TOUR_ANCHOR.resources, TOUR_ANCHOR.menu) },
  { id: 'mcp', since: 1, target: anchor(TOUR_ANCHOR.mcp, TOUR_ANCHOR.menu) },
  { id: 'account', since: 1, target: anchor(TOUR_ANCHOR.account, TOUR_ANCHOR.menu) },
];

/** The newest `since`: the version a user has seen after finishing the whole tour. */
export function tourVersion(steps: readonly { since: number }[]): number {
  return steps.reduce((max, step) => Math.max(max, step.since), 0);
}

/** Key of the step's title and body under `shell.tour.steps`. */
export function stepMessageKey(step: TourStep): string {
  return `app.${step.id}`;
}
