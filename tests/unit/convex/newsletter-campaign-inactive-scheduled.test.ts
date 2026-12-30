// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { inactiveRunMessage } from '../../../convex/newsletterCampaign';
import { makeConvexTest } from '../_convex-test-setup';

/** The inactive rule left scheduled in Convex for a date, with its outcome emailed on the alert path. */

type T = ReturnType<typeof makeConvexTest>;
const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const HOUR = 60 * 60 * 1000;
let mails: { subject: string; text: string; to: string[] }[] = [];

beforeEach(() => {
  mails = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      mails.push(JSON.parse(String(init?.body)));
      return new Response('{"id":"x"}', { status: 200 });
    }),
  );
  vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
  vi.stubEnv('RESEND_ALERT_FROM', 'Alertas <alertas@mail.example.com>');
  vi.stubEnv('RESEND_ALERT_TO', 'owner@example.com');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One sent edition: a reader who opened it and two who did not. `opened: false` = tracking looked off. */
async function seed(t: T, { opened = true } = {}) {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  const admin = t.withIdentity({ subject: adminId as string });
  const now = Date.now();
  const editionId = await t.run(async (ctx) => {
    const id: Id<'newsletterEditions'> = await ctx.db.insert('newsletterEditions', {
      editionNumber: 0,
      title: 'E01',
      previewText: '',
      kind: 'plain',
      plain: { subject: 's', body: 'Hola' },
      contentFormat: 'raw',
      status: 'sent',
      sentAt: now,
      createdAt: now,
      updatedAt: now,
    });
    for (const email of ['reader@example.com', 'silent1@example.com', 'silent2@example.com']) {
      await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email,
        token: `t-${email}`,
        createdAt: now,
        used: false,
        editionId: id,
        deliveredAt: now,
        ...(opened && email === 'reader@example.com' ? { openedAt: now } : {}),
      });
    }
    return id;
  });
  return { admin, editionId };
}
const marked = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('newsletterSubscribers').collect())
      .filter((r) => r.campaignInactiveAt !== undefined)
      .map((r) => r.email),
  );

describe('scheduled inactive run', () => {
  it('marks at its time and emails the counts and the markedAt to undo it', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const { runAt } = await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      openTrackingCheckedEditionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    expect(runAt).toBeGreaterThan(Date.now());
    expect(await marked(t)).toEqual([]);
    // Only up to the run's time (the watchdog fires 20 min later).
    vi.advanceTimersByTime(HOUR + 1000);
    await t.finishInProgressScheduledFunctions();
    expect((await marked(t)).sort()).toEqual(['silent1@example.com', 'silent2@example.com']);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: ['owner@example.com'], subject: expect.stringContaining('2 marcados') });
    expect(mails[0].text).toMatch(/markedAt=\d+/);
  });

  it('with tracking apparently off it marks nobody and emails why', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t, { opened: false });
    await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    // Only up to the run's time (the watchdog fires 20 min later).
    vi.advanceTimersByTime(HOUR + 1000);
    await t.finishInProgressScheduledFunctions();
    expect(await marked(t)).toEqual([]);
    expect(mails[0].subject).toContain('NO aplicada');
    expect(mails[0].text).toContain('TRACKING_OFF');
  });

  it('can be cancelled before it runs, refuses a past time, and is admin only', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    await expect(
      admin.mutation(api.newsletterCampaign.scheduleInactiveRun, { editionIds: [editionId], runAt: Date.now() - 1 }),
    ).rejects.toThrow(/futuro/);
    const memberId = await t.run((ctx) => ctx.db.insert('users', { email: 'm@example.com' }));
    await expect(
      t
        .withIdentity({ subject: memberId as string })
        .mutation(api.newsletterCampaign.scheduleInactiveRun, { editionIds: [editionId], runAt: Date.now() + HOUR }),
    ).rejects.toThrow(/Not authorized|admin/i);
    expect(await t.run((ctx) => ctx.db.query('scheduledInactiveRuns').collect())).toEqual([]);
    await expect(
      admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
        editionIds: [editionId, editionId],
        runAt: Date.now() + HOUR,
      }),
    ).rejects.toThrow(/repetidas/);
    const { runId } = await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      openTrackingCheckedEditionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    await expect(
      t
        .withIdentity({ subject: memberId as string })
        .mutation(api.newsletterCampaign.cancelScheduledInactiveRun, { runId }),
    ).rejects.toThrow(/Not authorized|admin/i);
    await admin.mutation(api.newsletterCampaign.cancelScheduledInactiveRun, { runId });
    // Only up to the run's time (the watchdog fires 20 min later).
    vi.advanceTimersByTime(HOUR + 1000);
    await t.finishInProgressScheduledFunctions();
    expect(await marked(t)).toEqual([]);
    expect(mails).toEqual([]);
  });

  it('a run id authorizes the internal reads only while that run is executing', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const { runId } = await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    // Pending (not running yet): no identity and a pending run id is refused.
    await expect(
      t.query(internal.newsletterCampaign.checkInactiveEditions, { editionIds: [editionId], runId }),
    ).rejects.toThrow(/Not authorized/);
    await expect(
      t.query(internal.newsletterCampaign.checkInactiveEditions, { editionIds: [editionId] }),
    ).rejects.toThrow(/Not authenticated|Not authorized|admin/i);
    // Running and fresh: authorized. Stale (past the window) or finished: refused.
    await t.run((ctx) => ctx.db.patch(runId, { status: 'running', startedAt: Date.now() }));
    await expect(
      t.query(internal.newsletterCampaign.checkInactiveEditions, { editionIds: [editionId], runId }),
    ).resolves.toMatchObject({ campaignStart: expect.any(Number) });
    vi.advanceTimersByTime(16 * 60 * 1000);
    await expect(
      t.query(internal.newsletterCampaign.checkInactiveEditions, { editionIds: [editionId], runId }),
    ).rejects.toThrow(/Not authorized/);
    await t.run((ctx) => ctx.db.patch(runId, { status: 'done', startedAt: Date.now() }));
    await expect(
      t.query(internal.newsletterCampaign.checkInactiveEditions, { editionIds: [editionId], runId }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('runs once: a second start of the same run is skipped', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const { runId } = await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      openTrackingCheckedEditionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    expect(await t.action(internal.newsletterCampaign.runScheduledInactive, { runId })).toEqual({ outcome: 'done' });
    expect(await t.action(internal.newsletterCampaign.runScheduledInactive, { runId })).toEqual({ outcome: 'skipped' });
    expect(mails).toHaveLength(1);
  });

  it('the watchdog reports a run that never finished, with its markedAt', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const { runId } = await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    // As if the action died after storing its markedAt.
    await t.run((ctx) => ctx.db.patch(runId, { status: 'running', startedAt: Date.now(), markedAt: 123 }));
    expect(await t.action(internal.newsletterCampaign.watchScheduledInactive, { runId })).toEqual({ action: 'failed' });
    expect(mails[0].subject).toContain('no terminó');
    expect(mails[0].text).toContain('markedAt=123');
    expect(await t.run((ctx) => ctx.db.get(runId))).toMatchObject({ status: 'failed', notified: true });
    expect(await t.action(internal.newsletterCampaign.watchScheduledInactive, { runId })).toEqual({ action: 'none' });
  });

  it('an outcome email that could not go is re-sent by the watchdog', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const { runId } = await admin.mutation(api.newsletterCampaign.scheduleInactiveRun, {
      editionIds: [editionId],
      openTrackingCheckedEditionIds: [editionId],
      runAt: Date.now() + HOUR,
    });
    vi.stubEnv('RESEND_ALERT_API_KEY', '');
    await t.action(internal.newsletterCampaign.runScheduledInactive, { runId });
    expect(mails).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(runId))).toMatchObject({ status: 'done', notified: false });
    vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
    expect(await t.action(internal.newsletterCampaign.watchScheduledInactive, { runId })).toEqual({
      action: 'renotified',
    });
    expect(mails[0].subject).toContain('aplicada');
  });
});

describe('inactiveRunMessage', () => {
  it('a partial run is not reported as not applied', () => {
    const m = inactiveRunMessage({ refusal: { code: 'INACTIVE_PARTIAL', markedAt: 42, message: 'x' } });
    expect(m.subject).toContain('A MEDIAS');
    expect(m.text).toContain('markedAt=42');
    expect(m.text).not.toContain('toda la lista activa');
  });
});
