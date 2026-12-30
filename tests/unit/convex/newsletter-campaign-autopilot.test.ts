// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { splitBucketOf } from '../../../convex/lib/campaignAudience';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/**
 * Black Friday 2026 without a person at the keyboard: the rest of an A/B test
 * is scheduled together with its arms and waits for them, and the E03
 * follow-up is switched on ahead of time with `startsAt`.
 */

const { emailSend } = vi.hoisted(() => ({ emailSend: vi.fn() }));
vi.mock('resend', () => ({
  Resend: class {
    batch = { send: vi.fn() };
    emails = { send: emailSend };
  },
}));

type T = ReturnType<typeof makeConvexTest>;
type Client = ReturnType<T['withIdentity']>;
type Message = { to: string; subject: string };

let inbox: Message[] = [];
let counter = 0;
async function resendFake(message: Message) {
  inbox.push(message);
  return { data: { id: `id-${++counter}` }, error: null, headers: null };
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const BODY = { body: 'Hola, {nombre}:\n\nPrueba\n\nLaura' };
const lead = {
  bridgeSecret: TEST_BRIDGE_SECRET,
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
  origin: {},
};

async function seedAdmin(t: T): Promise<Client> {
  const id = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: id as string });
}
const addSubscriber = (t: T, email: string, fields: Partial<Doc<'newsletterSubscribers'>> = {}) =>
  t.run((ctx) => ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented, ...fields }));
const sendEdition = (t: T, editionId: Id<'newsletterEditions'>) =>
  t.action(internal.newsletterEditions.sendEdition, { editionId });
const editionOf = (t: T, id: Id<'newsletterEditions'>) => t.run((ctx) => ctx.db.get(id));
const sentTo = () => inbox.map((m) => m.to).sort();

function emailsIn(key: string, arm: 'a' | 'b' | 'rest', count: number): string[] {
  const found: string[] = [];
  for (let i = 0; found.length < count; i++) {
    const email = `${arm}${i}@example.com`;
    if (splitBucketOf(key, email) === arm) found.push(email);
  }
  return found;
}

async function abTest(t: T, admin: Client, key: string) {
  const mk = (arm: 'a' | 'b' | 'rest') =>
    admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: `${key} ${arm}`,
      subject: `Asunto ${arm}`,
      audience: { segments: [], split: { key, arm } },
    });
  return { a: (await mk('a')).id, b: (await mk('b')).id, rest: (await mk('rest')).id };
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_SEND_INTERVAL_MS', '0');
  inbox = [];
  emailSend.mockReset();
  emailSend.mockImplementation(resendFake);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the rest queued behind its arms', () => {
  it('schedules the rest behind scheduled arms, waits while they are pending and sends once they are sent', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [aMember] = emailsIn('q1', 'a', 1);
    const [bMember] = emailsIn('q1', 'b', 1);
    const [restMember] = emailsIn('q1', 'rest', 1);
    for (const email of [aMember, bMember, restMember]) await addSubscriber(t, email);
    const { a, b, rest } = await abTest(t, admin, 'q1');
    const at = Date.now() + DAY;
    await admin.mutation(api.newsletterEditions.schedule, { id: a, scheduledFor: at });
    await admin.mutation(api.newsletterEditions.schedule, { id: b, scheduledFor: at });

    // Not before the arms: it would come due while they are still waiting.
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: rest, scheduledFor: at - HOUR }),
    ).rejects.toThrow(/still a draft, scheduled/);
    await admin.mutation(api.newsletterEditions.schedule, { id: rest, scheduledFor: at + HOUR / 2 });

    // Due while the arms are still scheduled: it waits, still scheduled, sends nothing.
    await sendEdition(t, rest);
    expect(inbox).toEqual([]);
    expect(await editionOf(t, rest)).toMatchObject({ status: 'scheduled' });

    await sendEdition(t, a);
    await sendEdition(t, b);
    expect(sentTo()).toEqual([aMember, bMember].sort());
    inbox = [];
    await sendEdition(t, rest);
    expect(sentTo()).toEqual([restMember]);
    expect(await editionOf(t, rest)).toMatchObject({ status: 'sent' });
  });

  it('a failed arm still fails a due rest, and a draft arm still blocks scheduling it', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of [...emailsIn('q2', 'a', 1), ...emailsIn('q2', 'rest', 1)]) await addSubscriber(t, email);
    const { a, b, rest } = await abTest(t, admin, 'q2');
    const at = Date.now() + DAY;
    await admin.mutation(api.newsletterEditions.schedule, { id: a, scheduledFor: at });
    // Arm b is a draft: the rest cannot be queued yet.
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: rest, scheduledFor: at + HOUR }),
    ).rejects.toThrow(/still a draft, scheduled/);
    await admin.mutation(api.newsletterEditions.schedule, { id: b, scheduledFor: at });
    await admin.mutation(api.newsletterEditions.schedule, { id: rest, scheduledFor: at + HOUR });

    // Arm a fails: the rest must not go (nobody gets two subjects); it fails too.
    await t.run((ctx) => ctx.db.patch(a, { status: 'failed', sendError: 'boom' }));
    await sendEdition(t, rest);
    expect(inbox).toEqual([]);
    expect(await editionOf(t, rest)).toMatchObject({ status: 'failed' });
  });
});

describe('the queued rest, other paths', () => {
  it('sendNow refuses a rest whose arms have not gone, and the cron sends it once they did', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [aMember] = emailsIn('q3', 'a', 1);
    const [restMember] = emailsIn('q3', 'rest', 1);
    for (const email of [aMember, restMember]) await addSubscriber(t, email);
    const { a, b, rest } = await abTest(t, admin, 'q3');
    await admin.mutation(api.newsletterCampaign.abandonArm, { id: b });
    const at = Date.now() + HOUR;
    await admin.mutation(api.newsletterEditions.schedule, { id: a, scheduledFor: at });
    await admin.mutation(api.newsletterEditions.schedule, { id: rest, scheduledFor: at + HOUR / 2 });
    await expect(admin.mutation(api.newsletterEditions.sendNow, { id: rest })).rejects.toThrow(
      /have not been sent yet/,
    );

    // The arm is sending (fresh heartbeat): the due rest still waits.
    await t.run((ctx) => ctx.db.patch(a, { status: 'sending', updatedAt: Date.now() }));
    await sendEdition(t, rest);
    expect(await editionOf(t, rest)).toMatchObject({ status: 'scheduled' });

    // Back to scheduled and both due: the cron path sends the arm, then the rest on a later run.
    await t.run(async (ctx) => {
      await ctx.db.patch(a, { status: 'scheduled', scheduledFor: Date.now() - 2 });
      await ctx.db.patch(rest, { scheduledFor: Date.now() - 1 });
    });
    await t.mutation(internal.newsletterEditions.checkScheduled, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(internal.newsletterEditions.checkScheduled, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sentTo()).toEqual([aMember, restMember].sort());
    expect(await editionOf(t, rest)).toMatchObject({ status: 'sent' });
  });

  it('an arm stuck sending (stale heartbeat) fails the due rest instead of holding it', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, emailsIn('q4', 'rest', 1)[0]);
    const { a, b, rest } = await abTest(t, admin, 'q4');
    await admin.mutation(api.newsletterCampaign.abandonArm, { id: b });
    await admin.mutation(api.newsletterEditions.schedule, { id: a, scheduledFor: Date.now() + HOUR });
    await admin.mutation(api.newsletterEditions.schedule, { id: rest, scheduledFor: Date.now() + 2 * HOUR });
    await t.run((ctx) => ctx.db.patch(a, { status: 'sending', updatedAt: Date.now() - DAY }));
    await sendEdition(t, rest);
    expect(inbox).toEqual([]);
    expect(await editionOf(t, rest)).toMatchObject({ status: 'failed' });
  });
});

describe('E03 switched on ahead of time', () => {
  it('diagnostics before startsAt get no slot, after it they do', async () => {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
    vi.useFakeTimers();
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'E03', subject: 'E03' });
    const startsAt = Date.now() + 2 * DAY;
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + 10 * DAY,
      startsAt,
    });
    expect(await admin.query(api.newsletterCampaign.getDiagnosticFollowUp, {})).toMatchObject({
      enabled: true,
      startsAt,
    });
    await addSubscriber(t, 'ana@example.com');
    await addSubscriber(t, 'eva@example.com');
    const slotOf = (email: string) =>
      t.run((ctx) =>
        ctx.db
          .query('newsletterUnsubscribeTokens')
          .withIndex('by_automation_email', (q) => q.eq('automation', 'diagnosticFollowUp').eq('email', email))
          .first(),
      );

    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    expect(await slotOf('ana@example.com')).toBeNull();

    vi.setSystemTime(startsAt + 1);
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, name: 'Eva', email: 'eva@example.com' });
    expect(await slotOf('eva@example.com')).toMatchObject({ editionId: id });
  });

  it('refuses a startsAt not before sendBefore, and null clears it', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'E03', subject: 'E03' });
    const sendBefore = Date.now() + 5 * DAY;
    await expect(
      admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
        enabled: true,
        editionId: id,
        sendBefore,
        startsAt: sendBefore,
      }),
    ).rejects.toThrow(/startsAt debe ser anterior/);
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore,
      startsAt: Date.now() + DAY,
    });
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, startsAt: null });
    expect(await admin.query(api.newsletterCampaign.getDiagnosticFollowUp, {})).toMatchObject({ startsAt: null });
  });

  it('a slot claimed before a startsAt set later never sends', async () => {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'E03', subject: 'E03' });
    const sendBefore = Date.now() + 10 * DAY;
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: id, sendBefore });
    await addSubscriber(t, 'ana@example.com');
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const slot = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_automation_email', (q) =>
          q.eq('automation', 'diagnosticFollowUp').eq('email', 'ana@example.com'),
        )
        .first(),
    );
    expect(slot).not.toBeNull();
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, startsAt: Date.now() + HOUR });
    await t.run((ctx) => ctx.db.patch(slot!._id, { followUpDueAt: Date.now() - 1 }));
    await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: slot!._id });
    expect(inbox).toEqual([]);
  });

  it('refuses a startsAt so late that no diagnostic could get the follow-up in time', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'E03', subject: 'E03' });
    const sendBefore = Date.now() + 2 * DAY;
    await expect(
      admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
        enabled: true,
        editionId: id,
        sendBefore,
        startsAt: sendBefore - 26 * HOUR,
      }),
    ).rejects.toThrow(/ningún diagnóstico llegaría a tiempo/);
  });
});
