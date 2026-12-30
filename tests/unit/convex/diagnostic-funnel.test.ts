// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';
import {
  DIAGNOSTIC_COUNTER_SCAN_LIMIT,
  DIAGNOSTIC_LEAD_SCAN_LIMIT,
  DIAGNOSTIC_SOURCES_PER_DAY,
} from '../../../convex/diagnosticFunnel';

const lead = {
  bridgeSecret: BRIDGE_SECRET,
  name: 'Ana',
  email: 'ana@example.com',
  formVersion: 'short-v1',
  answers: [
    { questionId: 'breakpoint', optionId: 'noDirection' },
    { questionId: 'timeline', optionId: 'lt3m' },
    { questionId: 'experience', optionId: 'y10plus' },
  ],
  consentVersion: CONSENT_VERSION,
  locale: 'es',
  origin: { utm_source: 'linkedin' },
};

function beacon(step: 'started' | 'completed', origin: Record<string, string>, formVersion = 'short-v1') {
  return { bridgeSecret: BRIDGE_SECRET, step, formVersion, origin };
}

async function asAdmin(t: ConvexTestHarness) {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string });
}

async function seedPaying(t: ConvexTestHarness, email: string) {
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email });
    await ctx.db.insert('billingSubscriptions', {
      userId,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: Date.now() + 86_400_000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
}

describe('diagnostic funnel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('the beacon is bridge-gated and rejects unknown forms', async () => {
    const t = makeConvexTest();
    const { bridgeSecret: _secret, ...anonymous } = beacon('started', {});
    await expect(t.mutation(api.diagnosticFunnel.record, anonymous)).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.diagnosticFunnel.record, beacon('started', {}, 'nope'))).rejects.toThrow(
      /INVALID_FORM/,
    );
  });

  it('starts, completions, leads and paid leads by UTM source, for admins only', async () => {
    const t = makeConvexTest();
    for (let i = 0; i < 3; i += 1)
      await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'LinkedIn' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('completed', { utm_source: 'linkedin' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('completed', { utm_source: 'linkedin' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { referrer: 'google.com' }, 'long-v1'));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', {}));

    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    await t.mutation(api.careerDiagnosticLeads.submit, lead); // same person again: one lead
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'luis@example.com' });
    await seedPaying(t, 'ana@example.com');

    await expect(t.query(api.diagnosticFunnel.get, {})).rejects.toThrow();
    const admin = await asAdmin(t);
    const funnel = await admin.query(api.diagnosticFunnel.get, {});

    expect(funnel.totals).toEqual({ started: 5, completed: 2, leads: 2, paid: 1 });
    expect(funnel.sources).toEqual([
      { source: 'linkedin', started: 3, completed: 2, leads: 2, paid: 1 },
      { source: '(direct)', started: 1, completed: 0, leads: 0, paid: 0 },
      { source: '(referral: google.com)', started: 1, completed: 0, leads: 0, paid: 0 },
    ]);
  });

  it('only counts the requested window', async () => {
    const t = makeConvexTest();
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'youtube' }));
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, origin: { utm_source: 'youtube' } });
    vi.advanceTimersByTime(10 * 24 * 60 * 60 * 1000);
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'newsletter' }));

    const admin = await asAdmin(t);
    const funnel = await admin.query(api.diagnosticFunnel.get, { days: 7 });
    expect(funnel.sources).toEqual([{ source: 'newsletter', started: 1, completed: 0, leads: 0, paid: 0 }]);
  });

  it("folds a day's sources past the cap into (other), so a crafted beacon cannot add rows without end", async () => {
    const t = makeConvexTest();
    for (let i = 0; i < DIAGNOSTIC_SOURCES_PER_DAY; i += 1) {
      await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: `src${i}` }));
    }
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'one-too-many' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('completed', { utm_source: 'another' }));
    // A source already counted today keeps its own row.
    await t.mutation(api.diagnosticFunnel.record, beacon('completed', { utm_source: 'src0' }));

    const rows = await t.run((ctx) => ctx.db.query('diagnosticFunnelDailyCounts').collect());
    expect(new Set(rows.map((row) => row.source)).size).toBe(DIAGNOSTIC_SOURCES_PER_DAY + 1);

    const funnel = await (await asAdmin(t)).query(api.diagnosticFunnel.get, {});
    expect(funnel.sources.find((row) => row.source === '(other)')).toMatchObject({ started: 1, completed: 1 });
    expect(funnel.sources.find((row) => row.source === 'src0')).toMatchObject({ started: 1, completed: 1 });
    expect(funnel.truncated).toBe(false);
  });

  it('never folds direct visits or referring sites into (other): only arbitrary utm_source values', async () => {
    const t = makeConvexTest();
    for (let i = 0; i < DIAGNOSTIC_SOURCES_PER_DAY; i += 1) {
      await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: `src${i}` }));
    }
    await t.mutation(api.diagnosticFunnel.record, beacon('started', {}));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { referrer: 'news.ycombinator.com' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'one-too-many' }));

    const funnel = await (await asAdmin(t)).query(api.diagnosticFunnel.get, {});
    const sources = funnel.sources.map((row) => row.source);
    expect(sources).toContain('(direct)');
    expect(sources).toContain('(referral: news.ycombinator.com)');
    expect(funnel.sources.find((row) => row.source === '(other)')).toMatchObject({ started: 1 });
  });

  it('caps referring sites per day on their own, apart from utm sources; direct stays uncapped', async () => {
    const t = makeConvexTest();
    for (let i = 0; i < DIAGNOSTIC_SOURCES_PER_DAY; i += 1) {
      await t.mutation(api.diagnosticFunnel.record, beacon('started', { referrer: `site${i}.com` }));
      await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: `src${i}` }));
    }
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { referrer: 'one-too-many.com' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('completed', { referrer: 'site0.com' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', {}));

    const rows = await t.run((ctx) => ctx.db.query('diagnosticFunnelDailyCounts').collect());
    const sources = new Set(rows.map((row) => row.source));
    expect([...sources].filter((source) => source.startsWith('(referral: '))).toHaveLength(DIAGNOSTIC_SOURCES_PER_DAY);
    expect(sources.has('(referral: one-too-many.com)')).toBe(false);
    expect(sources.has('src49')).toBe(true);
    expect(sources.has('(direct)')).toBe(true);
    expect(rows.find((row) => row.source === '(other)')).toMatchObject({ step: 'started', count: 1 });
    expect(rows.find((row) => row.source === '(referral: site0.com)' && row.step === 'completed')).toBeDefined();
  });

  it("adds to a source's own row even when the day holds more rows than the cap reads", async () => {
    const t = makeConvexTest();
    const day = new Date().toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      const row = { day, step: 'started' as const, form: 'short' as const, count: 1 };
      for (let i = 0; i < 300; i += 1)
        await ctx.db.insert('diagnosticFunnelDailyCounts', { ...row, source: `(referral: s${i}.com)` });
      for (let i = 0; i < DIAGNOSTIC_SOURCES_PER_DAY; i += 1) {
        await ctx.db.insert('diagnosticFunnelDailyCounts', { ...row, source: `src${i}` });
      }
    });

    await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'src49' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: 'one-too-many' }));

    const rows = await t.run((ctx) => ctx.db.query('diagnosticFunnelDailyCounts').collect());
    expect(rows.find((row) => row.source === 'src49')?.count).toBe(2);
    expect(rows.find((row) => row.source === '(other)')?.count).toBe(1);
    expect(rows.some((row) => row.source === 'one-too-many')).toBe(false);
  });

  it('counts a utm_source seen today under another step as already inside the cap', async () => {
    const t = makeConvexTest();
    for (let i = 0; i < DIAGNOSTIC_SOURCES_PER_DAY; i += 1) {
      await t.mutation(api.diagnosticFunnel.record, beacon('started', { utm_source: `src${i}` }));
    }
    await t.mutation(api.diagnosticFunnel.record, beacon('completed', { utm_source: 'src7' }, 'long-v1'));

    const rows = await t.run((ctx) => ctx.db.query('diagnosticFunnelDailyCounts').collect());
    expect(rows.find((row) => row.source === 'src7' && row.step === 'completed')).toMatchObject({ form: 'long' });
  });

  it('merges counter rows stored under a raw referring host into its network', async () => {
    const t = makeConvexTest();
    const day = new Date().toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      const row = { day, step: 'started' as const, form: 'short' as const, count: 2 };
      await ctx.db.insert('diagnosticFunnelDailyCounts', { ...row, source: '(referral: www.linkedin.com)' });
      await ctx.db.insert('diagnosticFunnelDailyCounts', { ...row, source: '(referral: lnkd.in)' });
      await ctx.db.insert('diagnosticFunnelDailyCounts', { ...row, source: '(referral: google.es)' });
    });

    const funnel = await (await asAdmin(t)).query(api.diagnosticFunnel.get, {});
    expect(funnel.sources).toEqual([
      { source: '(referral: linkedin.com)', started: 4, completed: 0, leads: 0, paid: 0 },
      { source: '(referral: google.com)', started: 2, completed: 0, leads: 0, paid: 0 },
    ]);
  });

  it('says the counts are partial when the lead read stops at its bound', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    await t.run(async (ctx) => {
      const [first] = await ctx.db.query('careerDiagnosticLeads').collect();
      const { _id: _ignored, _creationTime: _time, ...row } = first;
      for (let i = 0; i < DIAGNOSTIC_LEAD_SCAN_LIMIT; i += 1) await ctx.db.insert('careerDiagnosticLeads', row);
    });

    const funnel = await (await asAdmin(t)).query(api.diagnosticFunnel.get, {});
    expect(funnel.truncated).toBe(true);
    expect(funnel.totals.leads).toBe(1);
  });

  it('groups referral beacons by network', async () => {
    const t = makeConvexTest();
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { referrer: 'www.linkedin.com' }));
    await t.mutation(api.diagnosticFunnel.record, beacon('started', { referrer: 'lnkd.in' }));

    const funnel = await (await asAdmin(t)).query(api.diagnosticFunnel.get, {});
    expect(funnel.sources).toEqual([
      { source: '(referral: linkedin.com)', started: 2, completed: 0, leads: 0, paid: 0 },
    ]);
  });

  it('reads a bounded number of counter rows and says when it stopped early', async () => {
    const t = makeConvexTest();
    const day = new Date().toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      for (let i = 0; i <= DIAGNOSTIC_COUNTER_SCAN_LIMIT; i += 1) {
        await ctx.db.insert('diagnosticFunnelDailyCounts', {
          day,
          step: 'started',
          form: 'short',
          source: `s${i}`,
          count: 1,
        });
      }
    });

    const funnel = await (await asAdmin(t)).query(api.diagnosticFunnel.get, {});
    expect(funnel.truncated).toBe(true);
    expect(funnel.totals.started).toBe(DIAGNOSTIC_COUNTER_SCAN_LIMIT);
  });
});
