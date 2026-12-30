// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { splitBucketOf } from '../../../convex/lib/campaignAudience';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Campaign sends: per-send eligibility, the 24 h replay
 * window, the shared account lookup for Pro buyers, delete and abandon rules,
 * Resend suppression, and the smaller items.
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
type Answer = {
  data: { id: string } | null;
  error: { name: string; statusCode: number | null; message: string } | null;
  headers: null;
};

/** Resend's idempotency, keys kept 24 h: after that the same key is a new email. */
const KEY_TTL_MS = 24 * 60 * 60 * 1000;
let inbox: Message[] = [];
let accepted = new Map<string, { payload: string; id: string; at: number }>();
let counter = 0;
async function resendFake(message: Message, options?: { idempotencyKey?: string }): Promise<Answer> {
  const key = options?.idempotencyKey;
  const payload = JSON.stringify(message);
  const known = key ? accepted.get(key) : undefined;
  if (known && Date.now() - known.at < KEY_TTL_MS) {
    return known.payload === payload
      ? { data: { id: known.id }, error: null, headers: null }
      : {
          data: null,
          error: { name: 'invalid_idempotent_request', statusCode: 409, message: 'reused' },
          headers: null,
        };
  }
  const id = `id-${++counter}`;
  if (key) accepted.set(key, { payload, id, at: Date.now() });
  inbox.push(message);
  return { data: { id }, error: null, headers: null };
}
const received = (address: string) => inbox.filter((m) => m.to === address).length;

const DAY = 24 * 60 * 60 * 1000;
const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const BODY = { body: 'Hola, {nombre}:\n\nPrueba\n\nLaura' };

async function seedAdmin(t: T): Promise<Client> {
  const id = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: id as string });
}
const addSubscriber = (t: T, email: string, fields: Partial<Doc<'newsletterSubscribers'>> = {}) =>
  t.run((ctx) => ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented, ...fields }));
const sendEdition = (t: T, editionId: Id<'newsletterEditions'>) =>
  t.action(internal.newsletterEditions.sendEdition, { editionId });
const edition = async (t: T, id: Id<'newsletterEditions'>) => (await t.run((ctx) => ctx.db.get(id)))!;
const tokenOf = (t: T, editionId: Id<'newsletterEditions'>, email: string) =>
  t.run((ctx) =>
    ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_edition_email', (q) => q.eq('editionId', editionId).eq('email', email))
      .first(),
  );
const subscriberRow = (t: T, email: string) =>
  t.run((ctx) =>
    ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first(),
  );
const plain = (admin: Client, title: string, extra: Record<string, unknown> = {}) =>
  admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title, subject: `Asunto ${title}`, ...extra });
function emailsIn(key: string, arm: 'a' | 'b' | 'rest', count: number, prefix: string = arm): string[] {
  const found: string[] = [];
  for (let i = 0; found.length < count; i++) {
    const email = `${prefix}${i}@example.com`;
    if (splitBucketOf(key, email) === arm) found.push(email);
  }
  return found;
}
/** A lost answer: Resend accepts, the response never arrives. */
function loseNextAnswer() {
  emailSend.mockImplementationOnce(async (message: Message, options?: { idempotencyKey?: string }) => {
    await resendFake(message, options);
    throw new Error('socket hang up');
  });
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_SEND_INTERVAL_MS', '0');
  inbox = [];
  accepted = new Map();
  emailSend.mockReset();
  emailSend.mockImplementation(resendFake);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('per-send eligibility and the replay window', () => {
  it('a recipient who unsubscribes while earlier ones of the page are sent is not sent, skipped or attempted', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of ['first@example.com', 'leaves@example.com', 'third@example.com']) await addSubscriber(t, email);
    const { id } = await plain(admin, 'page');
    emailSend.mockImplementationOnce(async (message: Message, options?: { idempotencyKey?: string }) => {
      const row = await subscriberRow(t, 'leaves@example.com');
      await t.run((ctx) => ctx.db.patch(row!._id, { status: 'unsubscribed', unsubscribedAt: Date.now() }));
      return resendFake(message, options);
    });
    await sendEdition(t, id);
    expect(received('first@example.com')).toBe(1);
    expect(received('leaves@example.com')).toBe(0);
    expect(received('third@example.com')).toBe(1);
    const left = await tokenOf(t, id, 'leaves@example.com');
    expect(left?.attemptedAt).toBeUndefined();
    expect(left?.skippedAt).toBeUndefined();
  });

  it('never resends an attempt left unresolved for more than 23 h; it is marked and counted, not duplicated', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'old@example.com');
    const { id } = await plain(admin, 'late retry');
    loseNextAnswer();
    await sendEdition(t, id);
    expect((await edition(t, id)).status).toBe('failed');
    vi.advanceTimersByTime(DAY + 60 * 60 * 1000);
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    expect(received('old@example.com')).toBe(1);
    expect(await tokenOf(t, id, 'old@example.com')).toMatchObject({ attemptExpiredAt: expect.any(Number) });
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [id] })).toMatchObject([
      { unresolvedExpired: 1 },
    ]);
    expect((await edition(t, id)).status).toBe('sent');
  });

  it('at 23.5 h an unresolved attempt is still not resent, even though Resend would still replay it', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'edge@example.com');
    const { id } = await plain(admin, 'edge retry');
    loseNextAnswer();
    await sendEdition(t, id);
    const callsBefore = emailSend.mock.calls.length;
    vi.advanceTimersByTime(23.5 * 60 * 60 * 1000);
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    expect(emailSend.mock.calls.length).toBe(callsBefore);
    expect(await tokenOf(t, id, 'edge@example.com')).toMatchObject({ attemptExpiredAt: expect.any(Number) });
  });
});

describe('Pro buyers through the shared account lookup', () => {
  it('a mixed-case legacy paid account, a canonical collision and a past monthly buyer are all left out', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of ['legacy@example.com', 'col@example.com', 'monthly@example.com', 'free@example.com']) {
      await addSubscriber(t, email);
    }
    await t.run(async (ctx) => {
      const paid = (userId: Id<'users'>, planCode: string) =>
        ctx.db.insert('billingSubscriptions', {
          userId,
          planCode,
          status: 'expired',
          createdAt: 1,
          updatedAt: 1,
        } as never);
      // Written before emails were normalized or keyed.
      await paid(await ctx.db.insert('users', { email: 'Legacy@Example.com' }), 'pro_3m_150');
      // Two accounts claim the same canonical inbox; the unnormalized one paid.
      await ctx.db.insert('users', {
        email: 'col@example.com',
        normalizedEmail: 'col@example.com',
        canonicalEmailKey: 'col@example.com',
      });
      await paid(await ctx.db.insert('users', { email: 'Col+Work@Example.com' }), 'pro_3m_150');
      await paid(
        await ctx.db.insert('users', {
          email: 'monthly@example.com',
          normalizedEmail: 'monthly@example.com',
          canonicalEmailKey: 'monthly@example.com',
        }),
        'pro_monthly_4900',
      );
      await ctx.db.insert('users', {
        email: 'free@example.com',
        normalizedEmail: 'free@example.com',
        canonicalEmailKey: 'free@example.com',
      });
    });
    const { id } = await plain(admin, 'E04', { audience: { segments: [], excludeProBuyers: true } });
    await sendEdition(t, id);
    expect(inbox.map((m) => m.to)).toEqual(['free@example.com']);
  });
});

describe('delete, abandon and duplicate rules', () => {
  it('deleteEdition refuses a claimed plain edition, one with unresolved attempts and one sending', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'x@example.com');
    const claimed = await plain(admin, 'claimed');
    loseNextAnswer();
    await sendEdition(t, claimed.id);
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id: claimed.id })).rejects.toThrow(
      /already started/,
    );

    const template = await admin.mutation(api.newsletterEditions.create, {
      title: 'Career Drop',
      previewText: 'p',
      tipOfTheWeek: { title: 't', content: 'c' },
      featuredResource: { title: 'r', description: 'd', url: '/recursos', type: 'guide' },
      motivationalQuote: { quote: 'q', author: 'a' },
    });
    await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'x@example.com',
        token: 'tok-open',
        createdAt: 1,
        used: false,
        editionId: template.id,
        attemptedAt: Date.now(),
      }),
    );
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id: template.id })).rejects.toThrow(
      /never recorded/,
    );

    const sending = await plain(admin, 'sending');
    await t.run((ctx) => ctx.db.patch(sending.id, { status: 'sending', updatedAt: Date.now() }));
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id: sending.id })).rejects.toThrow(
      /being sent/,
    );
  });

  it('the transient same-key-and-arm block does not abandon the arm', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, emailsIn('s', 'a', 1)[0]);
    const one = await plain(admin, 'one', { audience: { segments: [], split: { key: 's', arm: 'a' } } });
    const two = await plain(admin, 'two', { audience: { segments: [], split: { key: 's', arm: 'a' } } });
    await t.run((ctx) => ctx.db.patch(one.id, { status: 'sending', updatedAt: Date.now() }));
    await sendEdition(t, two.id);
    const blocked = await edition(t, two.id);
    expect(blocked.status).toBe('failed');
    expect(blocked.abandonedAt).toBeUndefined();
  });

  it('abandonArm is allowed when every unresolved attempt belongs to someone no longer eligible', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [a1] = emailsIn('ab', 'a', 1);
    const rowId = await addSubscriber(t, a1);
    const arm = await plain(admin, 'arm', { audience: { segments: [], split: { key: 'ab', arm: 'a' } } });
    loseNextAnswer();
    await sendEdition(t, arm.id);
    await expect(admin.mutation(api.newsletterCampaign.abandonArm, { id: arm.id })).rejects.toThrow(/sendNow first/);
    await t.run((ctx) => ctx.db.patch(rowId, { status: 'unsubscribed', unsubscribedAt: Date.now() }));
    expect(await admin.mutation(api.newsletterCampaign.abandonArm, { id: arm.id })).toEqual({
      success: true,
      abandoned: true,
    });
  });

  it('a started plain edition says to retry with sendNow, and its duplicate leaves out who it reached', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'got@example.com');
    await addSubscriber(t, 'missed@example.com');
    // Never attempted by the source (the run stopped before it): the copy must reach them.
    await addSubscriber(t, 'later@example.com');
    const source = await plain(admin, 'source');
    emailSend.mockImplementationOnce(resendFake).mockResolvedValueOnce({
      data: null,
      error: { name: 'internal_server_error', statusCode: 500, message: 'later' },
      headers: null,
    });
    await sendEdition(t, source.id);
    await expect(admin.mutation(api.newsletterCampaign.updatePlain, { id: source.id, subject: 'x' })).rejects.toThrow(
      /sendNow/,
    );
    const copy = await admin.mutation(api.newsletterEditions.duplicateAsDraft, { id: source.id });
    expect((await edition(t, copy.id)).audience).toMatchObject({ excludeReceivedEditionIds: [source.id] });
    inbox = [];
    await sendEdition(t, copy.id);
    // `got` was delivered by the source; `missed` was attempted by it (maybe received): neither again.
    expect(inbox.map((m) => m.to)).toEqual(['later@example.com']);
  });
});

describe('Resend suppression and suppression clearing', () => {
  it('email.suppressed is not a delivery, leaves the address out of receivedEditionIds and suppresses it locally', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'held@example.com');
    await addSubscriber(t, 'ok@example.com');
    const e01 = await plain(admin, 'E01');
    await sendEdition(t, e01.id);
    const held = (await tokenOf(t, e01.id, 'held@example.com'))!;
    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${randomBytes(24).toString('base64')}`);
    const body = JSON.stringify({ type: 'email.suppressed', data: { email_id: held.resendMessageId } });
    const ts = Math.floor(Date.now() / 1000);
    const key = Buffer.from(process.env.RESEND_WEBHOOK_SECRET!.slice('whsec_'.length), 'base64');
    const sig = createHmac('sha256', key).update(`evt_s.${ts}.${body}`).digest('base64');
    const response = await t.fetch('/resend/webhook', {
      method: 'POST',
      headers: { 'svix-id': 'evt_s', 'svix-timestamp': String(ts), 'svix-signature': `v1,${sig}` },
      body,
    });
    expect(response.status).toBe(200);
    expect(await subscriberRow(t, 'held@example.com')).toMatchObject({ deliverySuppressedReason: 'suppressed' });
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [e01.id] })).toMatchObject([
      { accepted: 1, suppressed: 1 },
    ]);
    // Lifted by an admin, it is still not someone who "received E01".
    await admin.mutation(api.newsletterCampaign.liftSuppression, { email: 'held@example.com' });
    const e02 = await plain(admin, 'E02', { audience: { segments: [], receivedEditionIds: [e01.id] } });
    inbox = [];
    await sendEdition(t, e02.id);
    expect(inbox.map((m) => m.to)).toEqual(['ok@example.com']);
  });

  it('a renewed opt-in never clears a complaint; only liftSuppression does', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'spam@example.com' });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'google', providerAccountId: 'g-2' } as never);
      await ctx.db.insert('newsletterSubscribers', {
        email: 'spam@example.com',
        subscribedAt: 1,
        status: 'unsubscribed',
        deliverySuppressedAt: 1,
        deliverySuppressedReason: 'complained',
      });
      return id;
    });
    await t.withIdentity({ subject: userId as string }).mutation(api.newsletter.subscribeSelf, {});
    expect(await subscriberRow(t, 'spam@example.com')).toMatchObject({
      status: 'active',
      deliverySuppressedReason: 'complained',
    });
    await admin.mutation(api.newsletterCampaign.liftSuppression, { email: 'spam@example.com' });
    expect((await subscriberRow(t, 'spam@example.com'))?.deliverySuppressedAt).toBeUndefined();
  });
});

describe('smaller final items', () => {
  it('planDiagnosticFollowUp takes no edition argument any more (the slot decides)', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await plain(admin, 'E03');
    await expect(
      t.mutation(internal.newsletterCampaign.planDiagnosticFollowUp, {
        email: 'a@example.com',
        editionId: id,
      } as never),
    ).rejects.toThrow();
  });

  it('paces successive provider calls about one second apart by default', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of ['s1@example.com', 's2@example.com', 's3@example.com']) await addSubscriber(t, email);
    const { id } = await plain(admin, 'paced');
    vi.stubEnv('RESEND_SEND_INTERVAL_MS', undefined);
    vi.useFakeTimers();
    const callTimes: number[] = [];
    emailSend.mockImplementation(async (message: Message, options?: { idempotencyKey?: string }) => {
      callTimes.push(Date.now());
      return resendFake(message, options);
    });
    const run = sendEdition(t, id);
    for (let i = 0; i < 8 && callTimes.length < 3; i++) await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(1000);
    await run;
    expect(callTimes).toHaveLength(3);
    expect(callTimes[1] - callTimes[0]).toBeGreaterThanOrEqual(1000);
    expect(callTimes[2] - callTimes[1]).toBeGreaterThanOrEqual(1000);
  });
});
