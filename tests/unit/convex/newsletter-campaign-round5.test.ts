// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/** Campaign sends: lease, replay and consent edge cases. */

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
const subscriberRow = (t: T, email: string) =>
  t.run((ctx) =>
    ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first(),
  );
const plain = (admin: Client, title: string) =>
  admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title, subject: `Asunto ${title}` });
const slotOf = (t: T, email = 'ana@example.com') =>
  t.run((ctx) =>
    ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_automation_email', (q) => q.eq('automation', 'diagnosticFollowUp').eq('email', email))
      .first(),
  );
const makeDue = (t: T, slotId: Id<'newsletterUnsubscribeTokens'>) =>
  t.run((ctx) => ctx.db.patch(slotId, { followUpDueAt: Date.now() - 1 }));

async function followUpSetup(t: T, sendBefore = Date.now() + 5 * DAY) {
  vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
  const admin = await seedAdmin(t);
  const { id } = await plain(admin, 'E03');
  await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: id, sendBefore });
  await addSubscriber(t, 'ana@example.com');
  return { admin, id };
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

describe('claim before every provider attempt', () => {
  it('a recipient who unsubscribes during a 429 wait is not sent on the retry, nor skipped', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const rowId = await addSubscriber(t, 'wait@example.com');
    const { id } = await plain(admin, 'retry');
    emailSend.mockImplementationOnce(async () => {
      await t.run((ctx) => ctx.db.patch(rowId, { status: 'unsubscribed', unsubscribedAt: Date.now() }));
      return {
        data: null,
        error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'slow down' },
        headers: { 'retry-after': '1' },
      };
    });
    await sendEdition(t, id);
    expect(emailSend).toHaveBeenCalledTimes(1);
    expect(inbox).toHaveLength(0);
    const token = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', id).eq('email', 'wait@example.com'))
        .first(),
    );
    expect(token?.skippedAt).toBeUndefined();
    expect(token?.deliveredAt).toBeUndefined();
  });
});

describe('monotonic suppression', () => {
  it('a complaint upgrades a bounce, and a fresh confirmation then does not clear it', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'both@example.com' });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'google', providerAccountId: 'g-9' } as never);
      const subscriberId = await ctx.db.insert('newsletterSubscribers', {
        email: 'both@example.com',
        subscribedAt: 1,
        ...consented,
      });
      // One delivery per event, both to this subscriber.
      for (const svixId of ['e1', 'e2']) {
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email: 'both@example.com',
          token: `t-${svixId}`,
          createdAt: 1,
          used: false,
          deliveredAt: 1,
          resendMessageId: `m-${svixId}`,
          subscriberId,
        });
      }
      return id;
    });
    await t.mutation(internal.resendWebhook.recordEvent, {
      svixId: 'e1',
      type: 'email.bounced',
      messageId: 'm-e1',
      bounceType: 'Permanent',
    });
    expect(await subscriberRow(t, 'both@example.com')).toMatchObject({ deliverySuppressedReason: 'bounced' });
    await t.mutation(internal.resendWebhook.recordEvent, { svixId: 'e2', type: 'email.complained', messageId: 'm-e2' });
    expect(await subscriberRow(t, 'both@example.com')).toMatchObject({ deliverySuppressedReason: 'complained' });
    // A later bounce never downgrades it.
    await t.mutation(internal.resendWebhook.recordEvent, {
      svixId: 'e3',
      type: 'email.bounced',
      messageId: 'm-e1',
      bounceType: 'Permanent',
    });
    expect(await subscriberRow(t, 'both@example.com')).toMatchObject({ deliverySuppressedReason: 'complained' });
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'both@example.com'))
        .first();
      await ctx.db.patch(row!._id, { status: 'unsubscribed', unsubscribedAt: 2 });
    });
    await t.withIdentity({ subject: userId as string }).mutation(api.newsletter.subscribeSelf, {});
    expect(await subscriberRow(t, 'both@example.com')).toMatchObject({
      status: 'active',
      deliverySuppressedReason: 'complained',
    });
  });
});

describe('E03 final claim and job contract', () => {
  it('the final claim refuses when the automation was switched off, the lease is not ours, or the cutoff passed', async () => {
    const t = makeConvexTest();
    const { admin } = await followUpSetup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const slot = (await slotOf(t))!;
    await makeDue(t, slot._id);
    const plan = await t.mutation(internal.newsletterCampaign.planDiagnosticFollowUp, { slotId: slot._id });
    expect(plan).toMatchObject({ send: true });
    const leaseOwner = (plan as { leaseOwner: string }).leaseOwner;

    expect(
      await t.mutation(internal.newsletterEditions.claimRecipientSend, {
        tokenId: slot._id,
        leaseOwner: 'someone-else',
      }),
    ).toEqual({
      send: false,
      reason: 'notLeaseOwner',
    });
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: false });
    expect(await t.mutation(internal.newsletterEditions.claimRecipientSend, { tokenId: slot._id, leaseOwner })).toEqual(
      {
        send: false,
        reason: 'automationOff',
      },
    );
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      sendBefore: Date.now() + 2 * HOUR,
    });
    expect(await t.mutation(internal.newsletterEditions.claimRecipientSend, { tokenId: slot._id, leaseOwner })).toEqual(
      {
        send: false,
        reason: 'pastDeadline',
      },
    );
    expect((await slotOf(t))?.attemptedAt).toBeUndefined();
  });

  it('jobs carry their slot: a missing or replaced slot sends nothing, and the send path never creates one', async () => {
    const t = makeConvexTest();
    await followUpSetup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const old = (await slotOf(t))!;
    // Replaced: the old slot is gone and a new one took its place.
    await t.run(async (ctx) => {
      await ctx.db.delete(old._id);
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'ana@example.com',
        token: 't-new',
        createdAt: 1,
        used: false,
        editionId: old.editionId,
        automation: 'diagnosticFollowUp',
        followUpAttempts: 0,
      });
    });
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: old._id })).toEqual({
      sent: false,
      reason: 'noSlot',
    });
    // A token that is not a follow-up slot is never used as one.
    const plainToken = await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', { email: 'x@example.com', token: 't-x', createdAt: 1, used: false }),
    );
    const before = (await t.run((ctx) => ctx.db.query('newsletterUnsubscribeTokens').collect())).length;
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: plainToken })).toEqual({
      sent: false,
      reason: 'noSlot',
    });
    expect((await t.run((ctx) => ctx.db.query('newsletterUnsubscribeTokens').collect())).length).toBe(before);
    expect(inbox).toHaveLength(0);
  });

  it('an attempted slot the run cannot send stops being due and, past the window, is marked expired', async () => {
    const t = makeConvexTest();
    const { admin, id } = await followUpSetup(t);
    const slotId = await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'ana@example.com',
        token: 't-att',
        createdAt: 1,
        used: false,
        editionId: id,
        automation: 'diagnosticFollowUp',
        attemptedAt: Date.now() - 25 * HOUR,
        followUpAttempts: 1,
        followUpDueAt: Date.now() - HOUR,
      }),
    );
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: false });
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId })).toMatchObject({
      reason: 'disabled',
    });
    const slot = await t.run((ctx) => ctx.db.get(slotId));
    expect(slot?.followUpDueAt).toBeUndefined();
    expect(slot?.attemptExpiredAt).toEqual(expect.any(Number));
    expect(await t.mutation(internal.newsletterCampaign.sweepDiagnosticFollowUps, {})).toEqual({
      looked: 0,
      rescheduled: 0,
    });
  });

  it('never schedules a follow-up that would land within 3 h of the deadline', async () => {
    const t = makeConvexTest();
    await followUpSetup(t, Date.now() + DAY + 2 * HOUR);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    expect(await slotOf(t)).toBeNull();
  });
});

async function sendEdition(t: T, editionId: Id<'newsletterEditions'>) {
  return t.action(internal.newsletterEditions.sendEdition, { editionId });
}
