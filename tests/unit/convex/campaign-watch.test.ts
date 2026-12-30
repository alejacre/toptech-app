// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;
const MIN = 60 * 1000;
let mails: { subject: string; text: string }[] = [];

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
  vi.stubEnv('CAMPAIGN_WATCH_ENABLED', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function edition(t: T, fields: Record<string, unknown>): Promise<Id<'newsletterEditions'>> {
  return t.run((ctx) =>
    ctx.db.insert('newsletterEditions', {
      editionNumber: 0,
      title: 'V2 · Se cae al final',
      previewText: '',
      kind: 'plain',
      plain: { subject: 's', body: 'Hola' },
      contentFormat: 'raw',
      status: 'draft',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...fields,
    } as never),
  );
}

describe('campaign watch', () => {
  it('stays quiet when nothing is wrong', async () => {
    const t = makeConvexTest();
    await edition(t, { status: 'scheduled', scheduledFor: Date.now() + 60 * MIN });
    expect(await t.action(internal.campaignWatch.check, {})).toEqual({ problems: 0, retried: 0, notified: false });
    expect(mails).toEqual([]);
  });

  it('emails a failed edition once, retries it twice 20 min apart, then says it needs a manual resend', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const id = await edition(t, {
      status: 'failed',
      sendError: 'provider 500',
      updatedAt: Date.now(),
      firstClaimedAt: Date.now(),
    });
    // Just failed: alert now, retry later.
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ problems: 1, retried: 0, notified: true });
    expect(mails[0].text).toContain('falló (provider 500)');
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ notified: false });

    for (const n of [1, 2]) {
      vi.advanceTimersByTime(21 * MIN);
      await t.run((ctx) => ctx.db.patch(id, { status: 'failed', updatedAt: Date.now() - 21 * MIN }));
      const r = await t.action(internal.campaignWatch.check, {});
      expect(r.retried).toBe(1);
      expect((await t.run((ctx) => ctx.db.get(id)))?.autoRetries).toBe(n);
      // The retry runs sendEdition; here it fails again (no subscribers / provider stubbed).
      await t.run((ctx) => ctx.db.patch(id, { status: 'failed', updatedAt: Date.now() - 21 * MIN }));
    }
    vi.advanceTimersByTime(21 * MIN);
    const last = await t.action(internal.campaignWatch.check, {});
    expect(last.retried).toBe(0);
    expect(mails.at(-1)?.text).toContain('hay que reenviarla a mano');
  });

  it('emails a scheduled edition still not out 30 min after its time', async () => {
    const t = makeConvexTest();
    await edition(t, { status: 'scheduled', scheduledFor: Date.now() - 31 * MIN });
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ problems: 1, notified: true });
    expect(mails[0].text).toContain('programada y sin salir');
  });

  it('ignores abandoned arms and the automation edition, and reports E03 slots out of attempts', async () => {
    const t = makeConvexTest();
    await edition(t, { status: 'failed', abandonedAt: 1, updatedAt: 1 });
    const e03 = await edition(t, { status: 'draft', automation: 'diagnosticFollowUp' });
    await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'a@example.com',
        token: 't',
        createdAt: 1,
        used: false,
        editionId: e03,
        automation: 'diagnosticFollowUp',
        followUpAttempts: 3,
      }),
    );
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ problems: 1, notified: true });
    expect(mails[0].text).toContain('E03: 1 envío(s) agotaron');
  });

  it('keeps the problem pending when the alert could not go, and alerts again after a fix and a recurrence', async () => {
    const t = makeConvexTest();
    const id = await edition(t, { status: 'scheduled', scheduledFor: Date.now() - 31 * MIN });
    vi.stubEnv('RESEND_ALERT_API_KEY', '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ notified: false });
    vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ notified: true });
    await t.run((ctx) => ctx.db.patch(id, { status: 'sent' }));
    await t.action(internal.campaignWatch.check, {});
    await t.run((ctx) => ctx.db.patch(id, { status: 'scheduled' }));
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ notified: true });
    expect(mails).toHaveLength(2);
  });

  it('never retries an old failure on its own, and is off outside production unless enabled', async () => {
    const t = makeConvexTest();
    await edition(t, { status: 'failed', updatedAt: 1, firstClaimedAt: 1 });
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ retried: 0, notified: true });
    vi.stubEnv('CAMPAIGN_WATCH_ENABLED', '');
    expect(await t.action(internal.campaignWatch.check, {})).toEqual({ problems: 0, retried: 0, notified: false });
  });

  it('a failed A/B rest waits for its arms without spending retries, then is retried once they are sent', async () => {
    const t = makeConvexTest();
    const old = Date.now() - 30 * MIN;
    const split = (arm: string) => ({ audience: { segments: [], split: { key: 'k', arm } } });
    const arm = await edition(t, { status: 'failed', updatedAt: old, firstClaimedAt: old, ...split('a') });
    const rest = await edition(t, { status: 'failed', updatedAt: old, firstClaimedAt: old, ...split('rest') });
    const r1 = await t.action(internal.campaignWatch.check, {});
    expect(r1.retried).toBe(1); // only the arm
    expect((await t.run((ctx) => ctx.db.get(rest)))?.autoRetries ?? 0).toBe(0);
    expect(mails[0].text).toContain('espera a que salgan sus brazos');
    await t.run((ctx) => ctx.db.patch(arm, { status: 'sent' }));
    const r2 = await t.action(internal.campaignWatch.check, {});
    expect(r2.retried).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(rest)))?.autoRetries).toBe(1);
  });

  it('reports email.failed events of the last 24 h and an inactive run whose outcome email never went', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterWebhookEvents', { svixId: 's1', type: 'email.failed', receivedAt: Date.now() });
      await ctx.db.insert('newsletterWebhookEvents', { svixId: 's2', type: 'email.delivered', receivedAt: Date.now() });
      await ctx.db.insert('scheduledInactiveRuns', {
        editionIds: [],
        runAt: 1,
        status: 'done',
        notified: false,
        createdAt: 1,
      });
    });
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ problems: 2, notified: true });
    expect(mails[0].text).toContain('no pudo entregar 1 email');
    expect(mails[0].text).toContain('regla de inactivos');
  });

  it('does not count an E03 third attempt still in flight as exhausted', async () => {
    const t = makeConvexTest();
    const e03 = await edition(t, { status: 'draft', automation: 'diagnosticFollowUp' });
    await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'b@example.com',
        token: 't2',
        createdAt: 1,
        used: false,
        editionId: e03,
        automation: 'diagnosticFollowUp',
        followUpAttempts: 3,
        followUpLeaseUntil: Date.now() + 5 * MIN,
      }),
    );
    expect(await t.action(internal.campaignWatch.check, {})).toMatchObject({ problems: 0 });
  });

  it('real path: an arm fails, the due rest is failed by its claim, and once the arm is sent the rest is retried', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const split = (arm: string) => ({ audience: { segments: [], split: { key: 'e01', arm } } });
    const at = Date.now() - 31 * MIN;
    const arm = await edition(t, {
      status: 'failed',
      updatedAt: at,
      firstClaimedAt: at,
      scheduledFor: at,
      ...split('a'),
    });
    const rest = await edition(t, { status: 'scheduled', scheduledFor: Date.now() - MIN, ...split('rest') });
    // The 09:30 claim of the rest meets a failed arm: it becomes failed without ever being claimed.
    await t.action(internal.newsletterEditions.sendEdition, { editionId: rest });
    const failedRest = await t.run((ctx) => ctx.db.get(rest));
    expect(failedRest).toMatchObject({ status: 'failed' });
    expect(failedRest?.firstClaimedAt).toBeUndefined();
    // Watch: retries the arm; the rest waits and spends nothing.
    expect((await t.action(internal.campaignWatch.check, {})).retried).toBe(1);
    await t.run((ctx) => ctx.db.patch(arm, { status: 'sent' }));
    vi.advanceTimersByTime(21 * MIN);
    await t.run((ctx) => ctx.db.patch(rest, { updatedAt: Date.now() - 21 * MIN }));
    const r = await t.action(internal.campaignWatch.check, {});
    expect(r.retried).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(rest)))?.autoRetries).toBe(1);
  });
});
