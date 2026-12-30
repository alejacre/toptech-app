/**
 * Weekly plan for the job search: goals, how each is measured, and the streak.
 * Pure and deterministic (tested without a database). Keep it free of `@/`
 * aliases: Convex bundles it.
 *
 * ── Default goals per profile (Laura tunes them here, in this one table) ──
 *
 * | Profile            | Goals each week                                                 |
 * | ------------------ | --------------------------------------------------------------- |
 * | junior / 1st job   | 5 applications sent · 1 interview practice                      |
 * | mid (and unknown)  | 3 applications sent · 1 interview practice                      |
 * | senior / staff+    | 2 targeted applications · 1 networking contact · 1 interview   |
 *
 * "Targeted" means sent with a Mi CV or a cover letter made for that offer.
 * Users can edit their own goals; their list replaces these defaults.
 */

import { normalizeSeniority, type SeniorityBand } from './seniority';

export const GOAL_TYPES = [
  'applications',
  'targetedApplications',
  'interviewPrep',
  'networking',
  'saveOffers',
  'cvReview',
] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export interface WeeklyGoal {
  type: GoalType;
  target: number;
}

export type PlanProfile = SeniorityBand;

export const DEFAULT_GOALS: Record<PlanProfile, WeeklyGoal[]> = {
  junior: [
    { type: 'applications', target: 5 },
    { type: 'interviewPrep', target: 1 },
  ],
  mid: [
    { type: 'applications', target: 3 },
    { type: 'interviewPrep', target: 1 },
  ],
  senior: [
    { type: 'targetedApplications', target: 2 },
    { type: 'networking', target: 1 },
    { type: 'interviewPrep', target: 1 },
  ],
  staff: [
    { type: 'targetedApplications', target: 2 },
    { type: 'networking', target: 1 },
    { type: 'interviewPrep', target: 1 },
  ],
};

export const MAX_GOALS = 5;
export const MAX_TARGET = 20;
/** Goals with no product signal; the user checks them off by hand. */
export const MANUAL_GOALS: ReadonlySet<GoalType> = new Set(['networking']);

/** Which default table a profile gets: a first job reads as junior. */
export function planProfileFor(
  profile:
    | {
        seniorityLevel?: string;
        primaryObjective?: string;
      }
    | null
    | undefined,
): PlanProfile {
  if (profile?.primaryObjective === 'Primer empleo') return 'junior';
  return normalizeSeniority(profile?.seniorityLevel) ?? 'mid';
}

export function isGoalType(value: string): value is GoalType {
  return (GOAL_TYPES as readonly string[]).includes(value);
}

/** Validates user-edited goals: known types, no duplicates, 1..MAX_TARGET, at most MAX_GOALS. */
export function sanitizeGoals(goals: { type: string; target: number }[]): WeeklyGoal[] | null {
  if (goals.length === 0 || goals.length > MAX_GOALS) return null;
  const seen = new Set<string>();
  const clean: WeeklyGoal[] = [];
  for (const goal of goals) {
    if (!isGoalType(goal.type) || seen.has(goal.type)) return null;
    if (!Number.isInteger(goal.target) || goal.target < 1 || goal.target > MAX_TARGET) return null;
    seen.add(goal.type);
    clean.push({ type: goal.type, target: goal.target });
  }
  return clean;
}

// ── Weeks (Monday 00:00 Europe/Madrid, the product's market) ──

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TIME_ZONE = 'Europe/Madrid';
const MADRID_CALENDAR = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  weekday: 'short',
});

function zonedParts(ts: number) {
  const parts = MADRID_CALENDAR.formatToParts(new Date(ts));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: get('weekday'),
  };
}

const WEEKDAY_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

function mondayCalendarDate(ts: number): number {
  const p = zonedParts(ts);
  return Date.UTC(p.year, p.month - 1, p.day - (WEEKDAY_INDEX[p.weekday] ?? 0));
}

/** Start of the Madrid week (Monday 00:00 local) that contains `ts`, as a UTC timestamp. */
export function weekStartOf(ts: number): number {
  const mondayLocal = mondayCalendarDate(ts);
  // Madrid changes its clocks on Sunday. Resolve Monday's offset, not the
  // input day's offset, so a transition cannot split one calendar week.
  const p = zonedParts(mondayLocal);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - mondayLocal;
  return mondayLocal - offset;
}

// ── Progress ──

export interface PlanActivity {
  /** When each application was sent, and whether it was tailored (Mi CV or letter for it). */
  sent: { at: number; tailored: boolean }[];
  /** When each application was saved. */
  saved: number[];
  mockInterviews: number[];
  cvRoasts: number[];
  manual: { weekStart: number; type: string; count: number }[];
}

export interface GoalProgress extends WeeklyGoal {
  done: number;
  met: boolean;
  manual: boolean;
}

function inWeek(ts: number, weekStart: number, weekEnd: number): boolean {
  return ts >= weekStart && ts < weekEnd;
}

export function goalProgress(goals: WeeklyGoal[], activity: PlanActivity, weekStart: number): GoalProgress[] {
  const weekEnd = weekStartOf(weekStart + WEEK_MS + WEEK_MS / 2);
  return goals.map((goal) => {
    let done = 0;
    switch (goal.type) {
      case 'applications':
        done = activity.sent.filter((s) => inWeek(s.at, weekStart, weekEnd)).length;
        break;
      case 'targetedApplications':
        done = activity.sent.filter((s) => s.tailored && inWeek(s.at, weekStart, weekEnd)).length;
        break;
      case 'interviewPrep':
        done = activity.mockInterviews.filter((at) => inWeek(at, weekStart, weekEnd)).length;
        break;
      case 'saveOffers':
        done = activity.saved.filter((at) => inWeek(at, weekStart, weekEnd)).length;
        break;
      case 'cvReview':
        done = activity.cvRoasts.filter((at) => inWeek(at, weekStart, weekEnd)).length;
        break;
      case 'networking':
        // Existing buckets written on a clock-change Sunday may be one hour
        // off. Their midweek anchor still identifies the intended week.
        done = activity.manual
          .filter((m) => weekStartOf(m.weekStart + WEEK_MS / 2) === weekStart && m.type === goal.type)
          .reduce((total, m) => total + m.count, 0);
        break;
    }
    return { ...goal, done, met: done >= goal.target, manual: MANUAL_GOALS.has(goal.type) };
  });
}

export interface WeekSummary {
  weekStart: number;
  met: boolean;
}

/**
 * Streak in weeks: consecutive weeks whose every goal was met, ending with the
 * current week when it is already met, otherwise with last week. Weeks before
 * the search started never count.
 */
export function planStreak(
  goals: WeeklyGoal[],
  activity: PlanActivity,
  now: number,
  searchStart: number,
  maxWeeks = 26,
): { streak: number; currentMet: boolean; recent: WeekSummary[] } {
  const current = weekStartOf(now);
  const firstWeek = weekStartOf(searchStart);
  const weeks: WeekSummary[] = [];
  for (let i = 0; i < maxWeeks; i++) {
    const weekStart = weekStartOf(current - i * WEEK_MS + WEEK_MS / 2);
    if (weekStart < firstWeek) break;
    const met = goalProgress(goals, activity, weekStart).every((goal) => goal.met);
    weeks.push({ weekStart, met });
  }
  const currentMet = weeks[0]?.met ?? false;
  let streak = 0;
  for (const week of currentMet ? weeks : weeks.slice(1)) {
    if (!week.met) break;
    streak++;
  }
  return { streak, currentMet, recent: weeks.slice(0, 4).reverse() };
}

/** "Semana N de tu búsqueda": weeks since the search started, counting from 1. */
export function searchWeekNumber(searchStart: number, now: number): number {
  return Math.max(1, Math.floor((mondayCalendarDate(now) - mondayCalendarDate(searchStart)) / WEEK_MS) + 1);
}
