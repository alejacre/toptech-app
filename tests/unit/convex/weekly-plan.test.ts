// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GOALS,
  WEEK_MS,
  goalProgress,
  planProfileFor,
  planStreak,
  sanitizeGoals,
  searchWeekNumber,
  weekStartOf,
  type PlanActivity,
} from '../../../convex/lib/weeklyPlan';

// Wednesday 8 Oct 2026, 12:00 Madrid (10:00 UTC, CEST).
const NOW = Date.UTC(2026, 9, 8, 10, 0, 0);
const MONDAY = Date.UTC(2026, 9, 4, 22, 0, 0); // Mon 5 Oct 00:00 Madrid

function activity(overrides: Partial<PlanActivity> = {}): PlanActivity {
  return { sent: [], saved: [], mockInterviews: [], cvRoasts: [], manual: [], ...overrides };
}

describe('weekly plan defaults', () => {
  it('maps the profile to the documented default table', () => {
    expect(planProfileFor({ seniorityLevel: 'Junior' })).toBe('junior');
    expect(planProfileFor({ seniorityLevel: 'Senior', primaryObjective: 'Primer empleo' })).toBe('junior');
    expect(planProfileFor({ seniorityLevel: 'Mid' })).toBe('mid');
    expect(planProfileFor({ seniorityLevel: 'Lead/Manager+' })).toBe('staff');
    expect(planProfileFor(null)).toBe('mid');
    expect(DEFAULT_GOALS.junior).toEqual([
      { type: 'applications', target: 5 },
      { type: 'interviewPrep', target: 1 },
    ]);
    expect(DEFAULT_GOALS.senior.map((g) => g.type)).toEqual(['targetedApplications', 'networking', 'interviewPrep']);
  });

  it('accepts only known, unique goals with sane targets', () => {
    expect(sanitizeGoals([{ type: 'applications', target: 4 }])).toEqual([{ type: 'applications', target: 4 }]);
    expect(sanitizeGoals([])).toBeNull();
    expect(sanitizeGoals([{ type: 'hack', target: 1 }])).toBeNull();
    expect(sanitizeGoals([{ type: 'applications', target: 0 }])).toBeNull();
    expect(sanitizeGoals([{ type: 'applications', target: 21 }])).toBeNull();
    expect(sanitizeGoals([{ type: 'applications', target: 1.5 }])).toBeNull();
    expect(
      sanitizeGoals([
        { type: 'applications', target: 1 },
        { type: 'applications', target: 2 },
      ]),
    ).toBeNull();
  });
});

describe('weeks', () => {
  it.each([
    ['2026-03-29T12:00:00Z', '2026-03-22T23:00:00Z'],
    ['2026-10-25T12:00:00Z', '2026-10-18T22:00:00Z'],
  ])('keeps the same Madrid Monday through the clock change on %s', (now, monday) => {
    expect(weekStartOf(Date.parse(now))).toBe(Date.parse(monday));
  });

  it('counts calendar weeks across the shorter spring week', () => {
    expect(searchWeekNumber(Date.parse('2026-03-23T12:00:00Z'), Date.parse('2026-03-30T12:00:00Z'))).toBe(2);
  });

  it.each([
    ['2026-10-18T22:00:00Z', '2026-10-25T22:30:00Z', 1],
    ['2026-03-22T23:00:00Z', '2026-03-29T22:30:00Z', 0],
  ])('uses the calendar boundary for activity after %s', (monday, at, done) => {
    expect(
      goalProgress(
        [{ type: 'applications', target: 1 }],
        activity({ sent: [{ at: Date.parse(at), tailored: false }] }),
        Date.parse(monday),
      )[0].done,
    ).toBe(done);
  });

  it('starts weeks on Monday 00:00 in Madrid, across summer and winter time', () => {
    expect(weekStartOf(NOW)).toBe(MONDAY);
    expect(weekStartOf(MONDAY)).toBe(MONDAY);
    expect(weekStartOf(MONDAY - 1)).toBe(MONDAY - WEEK_MS);
    // Winter (CET, UTC+1): Mon 7 Dec 2026 00:00 Madrid = Sun 6 Dec 23:00 UTC.
    expect(weekStartOf(Date.UTC(2026, 11, 9, 12))).toBe(Date.UTC(2026, 11, 6, 23));
  });

  it('numbers the weeks of the search from 1', () => {
    expect(searchWeekNumber(NOW, NOW)).toBe(1);
    expect(searchWeekNumber(NOW - 2 * WEEK_MS, NOW)).toBe(3);
  });
});

describe('goal progress and streak', () => {
  const goals = [
    { type: 'targetedApplications' as const, target: 2 },
    { type: 'networking' as const, target: 1 },
  ];

  it('measures each goal inside the week only', () => {
    const progress = goalProgress(
      goals,
      activity({
        sent: [
          { at: MONDAY + 1, tailored: true },
          { at: MONDAY + 2, tailored: false },
          { at: MONDAY - 1, tailored: true },
        ],
        manual: [{ weekStart: MONDAY, type: 'networking', count: 1 }],
      }),
      MONDAY,
    );
    expect(progress).toEqual([
      { type: 'targetedApplications', target: 2, done: 1, met: false, manual: false },
      { type: 'networking', target: 1, done: 1, met: true, manual: true },
    ]);
  });

  it('counts consecutive met weeks, including this week once it is met', () => {
    const metWeek = (weekStart: number) => ({
      sent: [
        { at: weekStart + 10, tailored: true },
        { at: weekStart + 20, tailored: true },
      ],
      manual: { weekStart, type: 'networking', count: 1 },
    });
    const weeks = [MONDAY - WEEK_MS, MONDAY - 2 * WEEK_MS].map(metWeek);
    const twoPast = activity({ sent: weeks.flatMap((w) => w.sent), manual: weeks.map((w) => w.manual) });

    const before = planStreak(goals, twoPast, NOW, MONDAY - 5 * WEEK_MS);
    expect(before).toMatchObject({ streak: 2, currentMet: false });
    expect(before.recent.map((w) => w.met)).toEqual([false, true, true, false]);

    const now = metWeek(MONDAY);
    const withCurrent = activity({ sent: [...twoPast.sent, ...now.sent], manual: [...twoPast.manual, now.manual] });
    expect(planStreak(goals, withCurrent, NOW, MONDAY - 5 * WEEK_MS)).toMatchObject({ streak: 3, currentMet: true });
  });

  it('never counts weeks before the search started', () => {
    expect(planStreak(goals, activity(), NOW, NOW).recent).toHaveLength(1);
  });
});
