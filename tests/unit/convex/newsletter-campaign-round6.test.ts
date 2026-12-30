// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { splitBucketOf } from '../../../convex/lib/campaignAudience';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/** Campaign sends: the last edge cases. */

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
async function resendFake(message: Message) {
  inbox.push(message);
  return { data: { id: `id-${inbox.length}` }, error: null, headers: null };
}

const DAY = 24 * 60 * 60 * 1000;
const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const BODY = { body: 'Hola, {nombre}:\n\nPrueba\n\nLaura' };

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
const plain = (admin: Client, title: string, extra: Record<string, unknown> = {}) =>
  admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title, subject: `Asunto ${title}`, ...extra });
const sendEdition = (t: T, editionId: Id<'newsletterEditions'>) =>
  t.action(internal.newsletterEditions.sendEdition, { editionId });

/** A subscriber with one delivery per Resend message id, for webhook events. */
async function deliveredTwice(t: T, email: string) {
  return t.run(async (ctx) => {
    const subscriberId = await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented });
    for (const id of ['m1', 'm2']) {
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email,
        token: `t-${id}`,
        createdAt: 1,
        used: false,
        deliveredAt: 1,
        resendMessageId: id,
        subscriberId,
      });
    }
    return subscriberId;
  });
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

describe('suppression precedence', () => {
  it('email.suppressed upgrades a bounce, and a fresh confirmation keeps it suppressed', async () => {
    const t = makeConvexTest();
    await deliveredTwice(t, 'held@example.com');
    await t.mutation(internal.resendWebhook.recordEvent, {
      svixId: 'e1',
      type: 'email.bounced',
      messageId: 'm1',
      bounceType: 'Permanent',
    });
    await t.mutation(internal.resendWebhook.recordEvent, { svixId: 'e2', type: 'email.suppressed', messageId: 'm2' });
    expect(await subscriberRow(t, 'held@example.com')).toMatchObject({ deliverySuppressedReason: 'suppressed' });
    // A confirmation link sent now (after the suppression) still does not clear it.
    await t.run((ctx) =>
      ctx.db.insert('newsletterConfirmTokens', {
        email: 'held@example.com',
        token: 'c-held',
        locale: 'es',
        source: 'footer',
        consentVersion: '2026-10-20',
        createdAt: Date.now() + 1000,
        expiresAt: Date.now() + DAY,
        used: false,
      }),
    );
    await t.mutation(api.newsletter.confirmSubscription, { token: 'c-held' });
    expect(await subscriberRow(t, 'held@example.com')).toMatchObject({ deliverySuppressedReason: 'suppressed' });
  });
});

describe('confirmation timing', () => {
  it('a confirmation link minted before the bounce does not clear it; one minted after does', async () => {
    const t = makeConvexTest();
    await deliveredTwice(t, 'late@example.com');
    const insertToken = (token: string, createdAt: number) =>
      t.run((ctx) =>
        ctx.db.insert('newsletterConfirmTokens', {
          email: 'late@example.com',
          token,
          locale: 'es',
          source: 'footer',
          consentVersion: '2026-10-20',
          createdAt,
          expiresAt: Date.now() + DAY,
          used: false,
        }),
      );
    await insertToken('confirm-old', Date.now() - 60_000);
    await t.mutation(internal.resendWebhook.recordEvent, {
      svixId: 'e1',
      type: 'email.bounced',
      messageId: 'm1',
      bounceType: 'Permanent',
    });
    await t.mutation(api.newsletter.confirmSubscription, { token: 'confirm-old' });
    expect(await subscriberRow(t, 'late@example.com')).toMatchObject({ deliverySuppressedReason: 'bounced' });

    await insertToken('confirm-new', Date.now() + 60_000);
    await t.mutation(api.newsletter.confirmSubscription, { token: 'confirm-new' });
    expect((await subscriberRow(t, 'late@example.com'))?.deliverySuppressedAt).toBeUndefined();
  });
});

describe('replaced E03 edition in flight', () => {
  it('a never-attempted slot never sends the replaced edition; the next run sends the current one', async () => {
    const t = makeConvexTest();
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
    const admin = await seedAdmin(t);
    const old = await plain(admin, 'E03 old');
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: old.id,
      sendBefore: Date.now() + 5 * DAY,
    });
    await addSubscriber(t, 'ana@example.com');
    await t.mutation(api.careerDiagnosticLeads.submit, {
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
    });
    const slot = (await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_automation_email', (q) =>
          q.eq('automation', 'diagnosticFollowUp').eq('email', 'ana@example.com'),
        )
        .first(),
    ))!;
    await t.run((ctx) => ctx.db.patch(slot._id, { followUpDueAt: Date.now() - 1 }));
    const next = await plain(admin, 'E03 new');
    // The admin switches editions while this run is in flight: the plan is granted, then replaced.
    const planned = await t.mutation(internal.newsletterCampaign.planDiagnosticFollowUp, { slotId: slot._id });
    expect(planned).toMatchObject({ send: true, editionId: old.id });
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: next.id });
    const leaseOwner = (planned as { leaseOwner: string }).leaseOwner;
    expect(await t.mutation(internal.newsletterEditions.claimRecipientSend, { tokenId: slot._id, leaseOwner })).toEqual(
      {
        send: false,
        reason: 'editionReplaced',
      },
    );
    // Next run: re-planned onto the current edition.
    await t.run((ctx) => ctx.db.patch(slot._id, { followUpLeaseUntil: undefined, followUpDueAt: Date.now() - 1 }));
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: slot._id })).toEqual({
      sent: true,
    });
    expect(inbox.map((m) => m.subject)).toEqual(['Asunto E03 new']);
  });
});

describe('draft arms block the rest', () => {
  it('a never-scheduled, not abandoned arm blocks the rest with «retry or abandon it first»', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [r1] = (() => {
      const found: string[] = [];
      for (let i = 0; found.length < 1; i++)
        if (splitBucketOf('kd', `r${i}@example.com`) === 'rest') found.push(`r${i}@example.com`);
      return found;
    })();
    await addSubscriber(t, r1);
    const draftArm = await plain(admin, 'kd a', { audience: { segments: [], split: { key: 'kd', arm: 'a' } } });
    const rest = await plain(admin, 'kd rest', { audience: { segments: [], split: { key: 'kd', arm: 'rest' } } });
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: rest.id, scheduledFor: Date.now() + DAY }),
    ).rejects.toThrow(/retry or abandon it first/);
    await sendEdition(t, rest.id);
    expect(inbox).toHaveLength(0);
    await admin.mutation(api.newsletterCampaign.abandonArm, { id: draftArm.id });
    await admin.mutation(api.newsletterEditions.sendNow, { id: rest.id });
    await sendEdition(t, rest.id);
    expect(inbox.map((m) => m.to)).toEqual([r1]);
  });
});
