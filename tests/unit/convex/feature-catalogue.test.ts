// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import schema from '../../../convex/schema';
import { FEEDBACK_FEATURES, FIRST_USE_BADGES, FUNNEL_FEATURES, featureLabel } from '../../../convex/lib/features';
import { recordFeatureEvent } from '../../../convex/lib/featureEvents';
import { bumpDailyCounter, dayWindow } from '../../../convex/lib/dailyCounter';
import { makeConvexTest } from '../_convex-test-setup';

type FieldJson = { type: string; value?: unknown };
const tables = schema.tables as unknown as Record<
  string,
  { validator: { json: { value: Record<string, { fieldType: FieldJson }> } } }
>;

function literals(table: string, field: string): string[] {
  const type = tables[table].validator.json.value[field].fieldType;
  return (type.value as { value: string }[]).map((member) => member.value).sort();
}

afterEach(() => vi.useRealTimers());

describe('feature catalogue', () => {
  it('names the stored feedback topics', () => {
    expect([...FEEDBACK_FEATURES].sort()).toEqual(literals('feedback', 'feature'));
  });

  it('keeps the stored names of each tool', () => {
    expect(FUNNEL_FEATURES).toContain('linkedin');
    expect(featureLabel('linkedin')).toBe('Brand Boost');
    expect(FIRST_USE_BADGES.resume).toBe('first_resume');
    expect(featureLabel('jobTracker')).toBeUndefined();
  });
});

describe('recordFeatureEvent', () => {
  it('counts tool funnel events per day and only stores job search events', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T10:00:00Z'));
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'events@example.com' });
      await recordFeatureEvent(ctx, { userId, feature: 'cvRoast', event: 'started' });
      await recordFeatureEvent(ctx, { userId, feature: 'cvRoast', event: 'started' });
      await recordFeatureEvent(ctx, { userId, feature: 'jobSearch', event: 'badge_viewed', metadata: '{"x":1}' });
      const counters = await ctx.db.query('featureEventDailyCounts').collect();
      expect(counters.map(({ day, feature, event, count }) => ({ day, feature, event, count }))).toEqual([
        { day: '2026-11-24', feature: 'cvRoast', event: 'started', count: 2 },
      ]);
      expect(await ctx.db.query('featureEvents').collect()).toHaveLength(3);
    });
  });
});

describe('daily counters', () => {
  it('keeps one row per day and key', async () => {
    const t = makeConvexTest();
    const at = Date.parse('2026-11-24T23:59:00Z');
    await t.run(async (ctx) => {
      await bumpDailyCounter(ctx, 'funnelDailyCounts', { step: 'pricing_viewed' }, at);
      await bumpDailyCounter(ctx, 'funnelDailyCounts', { step: 'pricing_viewed' }, at);
      await bumpDailyCounter(ctx, 'funnelDailyCounts', { step: 'pricing_viewed' }, at + 120_000);
      const rows = await ctx.db.query('funnelDailyCounts').collect();
      expect(rows.map(({ day, count }) => [day, count])).toEqual([
        ['2026-11-24', 2],
        ['2026-11-25', 1],
      ]);
    });
  });

  it('clamps the window and starts it at that day’s midnight', () => {
    const now = Date.parse('2026-11-24T10:00:00Z');
    expect(dayWindow(7, 30, now)).toEqual({
      window: 7,
      sinceDay: '2026-11-18',
      sinceMs: Date.parse('2026-11-18T00:00:00Z'),
    });
    expect(dayWindow(0, 30, now).window).toBe(1);
    expect(dayWindow(400, 30, now).window).toBe(30);
  });
});
