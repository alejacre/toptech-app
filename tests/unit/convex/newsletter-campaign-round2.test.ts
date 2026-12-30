// @vitest-environment node
import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { splitBucketOf } from '../../../convex/lib/campaignAudience';
import { PREVIEW_PAGE_SIZE } from '../../../convex/newsletterCampaign';
import { classifyResendError, DEFAULT_SEND_INTERVAL_MS } from '../../../convex/sendNewsletter';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/**
 * Campaign sends: unresolved attempts, explicit Resend error
 * classes, one E03 per address with an atomic lease, chunked recording,
 * replay tracking by tags, and the smaller safeguards.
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
type Message = { to: string; subject: string; tags?: Array<{ name: string; value: string }> };
type Answer = {
  data: { id: string } | null;
  error: { name: string; statusCode: number | null; message: string } | null;
  headers: Record<string, string> | null;
};

let inbox: Message[] = [];
let accepted = new Map<string, { payload: string; id: string }>();
let counter = 0;
async function resendFake(message: Message, options?: { idempotencyKey?: string }): Promise<Answer> {
  const key = options?.idempotencyKey;
  const payload = JSON.stringify(message);
  const known = key ? accepted.get(key) : undefined;
  if (known) {
    return known.payload === payload
      ? { data: { id: known.id }, error: null, headers: null }
      : {
          data: null,
          error: { name: 'invalid_idempotent_request', statusCode: 409, message: 'reused' },
          headers: null,
        };
  }
  const id = `id-${++counter}`;
  if (key) accepted.set(key, { payload, id });
  inbox.push(message);
  return { data: { id }, error: null, headers: null };
}
const errorAnswer = (name: string, statusCode: number, message: string): Answer => ({
  data: null,
  error: { name, statusCode, message },
  headers: null,
});
const received = (address: string, part = '') =>
  inbox.filter((m) => m.to === address && m.subject.includes(part)).length;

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
function emailsIn(key: string, arm: 'a' | 'b' | 'rest', count: number, prefix: string = arm): string[] {
  const found: string[] = [];
  for (let i = 0; found.length < count; i++) {
    const email = `${prefix}${i}@example.com`;
    if (splitBucketOf(key, email) === arm) found.push(email);
  }
  return found;
}
const plain = (admin: Client, title: string, extra: Record<string, unknown> = {}) =>
  admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title, subject: `Asunto ${title}`, ...extra });

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_SEND_INTERVAL_MS', '0');
  inbox = [];
  accepted = new Map();
  emailSend.mockReset();
  emailSend.mockImplementation(resendFake);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('unresolved attempts', () => {
  it('writes attemptedAt before Resend is called, and an unresolved attempt counts as reached for the rest', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [a1] = emailsIn('u', 'a', 1);
    await addSubscriber(t, a1);
    const armA = await plain(admin, 'u a', { audience: { segments: [], split: { key: 'u', arm: 'a' } } });
    const rest = await plain(admin, 'u rest', { audience: { segments: [], split: { key: 'u', arm: 'rest' } } });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let seenBeforeCall: number | undefined;
    emailSend.mockImplementationOnce(async () => {
      seenBeforeCall = (await tokenOf(t, armA.id, a1))?.attemptedAt;
      throw new Error('socket hang up');
    });
    await sendEdition(t, armA.id);
    expect(seenBeforeCall).toEqual(expect.any(Number));
    const unresolved = await tokenOf(t, armA.id, a1);
    expect(unresolved?.attemptedAt).toEqual(expect.any(Number));
    expect(unresolved?.deliveredAt).toBeUndefined();
    // Even if the arm were out of the way, the rest would not take this address.
    await t.run((ctx) => ctx.db.patch(armA.id, { abandonedAt: Date.now() }));
    await sendEdition(t, rest.id);
    expect(received(a1)).toBe(0);
  });
});

describe('Resend error classes', () => {
  it('only recipient-specific refusals skip; sender, auth, quota and request errors stop', () => {
    expect(classifyResendError({ name: 'validation_error', statusCode: 422, message: 'Invalid `to` field.' })).toBe(
      'recipient',
    );
    expect(
      classifyResendError({ name: 'validation_error', statusCode: 403, message: 'The domain is not verified' }),
    ).toBe('stop');
    expect(
      classifyResendError({ name: 'invalid_from_address', statusCode: 422, message: 'Invalid `from` field.' }),
    ).toBe('stop');
    expect(classifyResendError({ name: 'invalid_api_key', statusCode: 403, message: 'API key is invalid' })).toBe(
      'stop',
    );
    expect(classifyResendError({ name: 'restricted_api_key', statusCode: 401, message: 'restricted' })).toBe('stop');
    expect(classifyResendError({ name: 'missing_api_key', statusCode: 401, message: 'missing' })).toBe('stop');
    expect(
      classifyResendError({ name: 'validation_error', statusCode: 422, message: 'Invalid `subject` field.' }),
    ).toBe('stop');
    expect(classifyResendError({ name: 'internal_server_error', statusCode: 500, message: 'x' })).toBe('stop');
    expect(classifyResendError({ name: 'rate_limit_exceeded', statusCode: 429, message: 'x' })).toBe('wait');
    expect(classifyResendError({ name: 'daily_quota_exceeded', statusCode: 429, message: 'x' })).toBe('wait');
  });

  it('a one-recipient page refused for the sender fails the broadcast and skips nobody', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'only@example.com');
    const { id } = await plain(admin, 'short');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    emailSend.mockResolvedValueOnce(errorAnswer('invalid_from_address', 422, 'Invalid `from` field.'));
    await sendEdition(t, id);
    expect((await edition(t, id)).status).toBe('failed');
    expect((await tokenOf(t, id, 'only@example.com'))?.skippedAt).toBeUndefined();
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    expect(received('only@example.com')).toBe(1);
  });

  it('a malformed recipient is skipped and the rest go on', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'bad@example.com');
    await addSubscriber(t, 'good@example.com');
    const { id } = await plain(admin, 'mixed');
    emailSend.mockImplementation(async (message: Message, options?: { idempotencyKey?: string }) =>
      message.to === 'bad@example.com'
        ? errorAnswer('validation_error', 422, 'Invalid `to` field.')
        : resendFake(message, options),
    );
    await sendEdition(t, id);
    expect(await edition(t, id)).toMatchObject({ status: 'sent', recipientCount: 1, skippedCount: 1 });
  });
});

describe('diagnostic follow-up slots', () => {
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
  const slots = (t: T) =>
    t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_automation_email', (q) =>
          q.eq('automation', 'diagnosticFollowUp').eq('email', 'ana@example.com'),
        )
        .collect(),
    );
  /** Ana's slot, made due now (the scheduler hands the job its slot 24 h later). */
  const dueSlotOf = async (t: T) => {
    const slot = (await slots(t))[0];
    if (!slot) throw new Error('no slot');
    if (slot.followUpDueAt !== undefined && slot.followUpDueAt > Date.now() && slot.followUpLeaseUntil === undefined) {
      await t.run((ctx) => ctx.db.patch(slot._id, { followUpDueAt: Date.now() - 1 }));
    }
    return slot._id;
  };

  async function setup(t: T) {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
    const admin = await seedAdmin(t);
    const { id } = await plain(admin, 'E03');
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + 5 * DAY,
    });
    await addSubscriber(t, 'ana@example.com');
    return { admin, id };
  }

  it('a sender error keeps the E03 slot (not skipped) and retries it; an attempted slot is never deleted', async () => {
    const t = makeConvexTest();
    const { admin, id } = await setup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    emailSend.mockResolvedValueOnce(errorAnswer('invalid_api_key', 403, 'API key is invalid'));
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: await dueSlotOf(t) })).toEqual({
      sent: false,
      reason: 'failed',
    });
    const [slot] = await slots(t);
    expect(slot).toMatchObject({ followUpAttempts: 1, attemptedAt: expect.any(Number) });
    expect(slot.skippedAt).toBeUndefined();

    // Switched off: the attempted slot stays, and a new diagnostic claims none.
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: false });
    await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: await dueSlotOf(t) });
    expect(await slots(t)).toHaveLength(1);
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: id });
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    expect(await slots(t)).toHaveLength(1);
  });

  it('freezes the automation edition at the first granted attempt', async () => {
    const t = makeConvexTest();
    const { admin, id } = await setup(t);
    // Her diagnostic claimed the slot; the job runs once it is due.
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    await t.mutation(internal.newsletterCampaign.planDiagnosticFollowUp, { slotId: await dueSlotOf(t) });
    expect((await edition(t, id)).firstClaimedAt).toEqual(expect.any(Number));
    await expect(admin.mutation(api.newsletterCampaign.updatePlain, { id, subject: 'Cambio' })).rejects.toThrow(
      /already started/,
    );
  });

  it('one E03 per address per automation: a replaced edition never sends a second one', async () => {
    const t = makeConvexTest();
    const { admin } = await setup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: await dueSlotOf(t) });
    expect(received('ana@example.com', 'E03')).toBe(1);
    const next = await plain(admin, 'E03 v2');
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: next.id });
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    expect(
      await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: await dueSlotOf(t) }),
    ).toMatchObject({
      reason: 'alreadySent',
    });
    expect(received('ana@example.com', 'E03 v2')).toBe(0);
    expect(await slots(t)).toHaveLength(1);
  });

  it('a lease: a second run never takes an attempt while the first holds it, and the sweep skips it', async () => {
    const t = makeConvexTest();
    await setup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const first = await t.mutation(internal.newsletterCampaign.planDiagnosticFollowUp, { slotId: await dueSlotOf(t) });
    expect(first).toMatchObject({ send: true });
    expect(
      await t.mutation(internal.newsletterCampaign.planDiagnosticFollowUp, { slotId: await dueSlotOf(t) }),
    ).toEqual({
      send: false,
      reason: 'leased',
    });
    const [slot] = await slots(t);
    expect(slot.followUpAttempts).toBe(1);
    await t.run((ctx) => ctx.db.patch(slot._id, { followUpDueAt: Date.now() - 60 * 60 * 1000 }));
    expect(await t.mutation(internal.newsletterCampaign.sweepDiagnosticFollowUps, {})).toEqual({
      looked: 1,
      rescheduled: 0,
    });
  });
});

describe('plain send recording and tracking', () => {
  it('records outcomes every 20 sends, so a killed run leaves at most a few unrecorded', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 45; i++)
        await ctx.db.insert('newsletterSubscribers', { email: `c${i}@example.com`, subscribedAt: 1, ...consented });
    });
    const { id } = await plain(admin, 'chunks');
    let recordedAtCall25: number | undefined;
    let calls = 0;
    emailSend.mockImplementation(async (message: Message, options?: { idempotencyKey?: string }) => {
      calls++;
      if (calls === 25) recordedAtCall25 = (await edition(t, id)).recipientCount ?? 0;
      return resendFake(message, options);
    });
    await sendEdition(t, id);
    expect(recordedAtCall25).toBe(20);
    expect((await edition(t, id)).recipientCount).toBe(45);
  });

  it('tags each plain email and joins a replayed send (no message id) to its delivery by those tags; email.failed is tracked', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'tag@example.com');
    const { id } = await plain(admin, 'tags');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Accepted, answer lost; the drifted payload on retry gets a 409: no message id is ever recorded.
    emailSend.mockImplementationOnce(async (message: Message, options?: { idempotencyKey?: string }) => {
      await resendFake(message, options);
      throw new Error('lost');
    });
    await sendEdition(t, id);
    await t.run(async (ctx) => {
      const stored = await ctx.db.get(id);
      await ctx.db.patch(id, { plain: { ...stored!.plain!, subject: 'Drift' } });
    });
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    const token = (await tokenOf(t, id, 'tag@example.com'))!;
    expect(token.deliveredAt).toEqual(expect.any(Number));
    expect(token.resendMessageId).toBeUndefined();
    expect(inbox[0].tags).toEqual([
      { name: 'edition_id', value: id },
      { name: 'token_id', value: token._id },
    ]);

    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${randomBytes(24).toString('base64')}`);
    const event = (type: string) =>
      JSON.stringify({
        type,
        created_at: 'x',
        data: { email_id: 'late-id', tags: { edition_id: id, token_id: token._id } },
      });
    for (const [svixId, type] of [
      ['evt_t1', 'email.opened'],
      ['evt_t2', 'email.failed'],
    ]) {
      expect((await t.fetch('/resend/webhook', signedWithNodeCrypto(event(type), svixId))).status).toBe(200);
    }
    expect(await tokenOf(t, id, 'tag@example.com')).toMatchObject({
      resendMessageId: 'late-id',
      openedAt: expect.any(Number),
      failedAt: expect.any(Number),
    });
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [id] })).toMatchObject([
      { uniqueOpens: 1, failed: 1 },
    ]);
  });
});

/** Svix scheme computed independently with node:crypto: v1, base64(HMAC-SHA256(key, `${id}.${ts}.${body}`)). */
function signedWithNodeCrypto(body: string, svixId: string, timestamp = Math.floor(Date.now() / 1000)) {
  const secret = process.env.RESEND_WEBHOOK_SECRET!;
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', key).update(`${svixId}.${timestamp}.${body}`).digest('base64');
  return {
    method: 'POST',
    headers: { 'svix-id': svixId, 'svix-timestamp': String(timestamp), 'svix-signature': `v1,${signature}` },
    body,
  };
}

describe('independent signature check', () => {
  it('accepts a node:crypto signature with a runtime secret and refuses it with one wrong byte', async () => {
    const t = makeConvexTest();
    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${randomBytes(24).toString('base64')}`);
    const body = JSON.stringify({ type: 'email.opened', data: { email_id: 'nobody' } });
    expect((await t.fetch('/resend/webhook', signedWithNodeCrypto(body, 'evt_n1'))).status).toBe(200);
    const request = signedWithNodeCrypto(body, 'evt_n2');
    const sig = request.headers['svix-signature'];
    const flipped = sig.slice(0, 5) + (sig[5] === 'A' ? 'B' : 'A') + sig.slice(6);
    expect(
      (await t.fetch('/resend/webhook', { ...request, headers: { ...request.headers, 'svix-signature': flipped } }))
        .status,
    ).toBe(401);
  });
});

describe('smaller round-2 items', () => {
  it('two editions with the same key and arm never send at once', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, emailsIn('same', 'a', 1)[0]);
    const one = await plain(admin, 'one', { audience: { segments: [], split: { key: 'same', arm: 'a' } } });
    const two = await plain(admin, 'two', { audience: { segments: [], split: { key: 'same', arm: 'a' } } });
    await t.run((ctx) => ctx.db.patch(one.id, { status: 'sending', updatedAt: Date.now() }));
    await sendEdition(t, two.id);
    expect(inbox).toHaveLength(0);
    expect((await edition(t, two.id)).sendError).toMatch(/same|arm is sending/);
  });

  it('drains more than one batch of parked events, and finds a split sibling beyond the newest 500 editions', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await plain(admin, 'parked');
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'p@example.com',
        token: 'tok-p',
        createdAt: 1,
        used: false,
        editionId: id,
      });
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('newsletterWebhookEvents', {
          svixId: `e${i}`,
          type: i === 59 ? 'email.clicked' : 'email.opened',
          resendMessageId: 'many',
          receivedAt: Date.now(),
          parked: true,
        });
      }
    });
    vi.useFakeTimers();
    await t.mutation(internal.newsletterEditions.recordDeliveries, {
      editionId: id,
      emails: ['p@example.com'],
      messageIds: [{ email: 'p@example.com', id: 'many' }],
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const events = await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect());
    expect(events.filter((e) => e.parked)).toHaveLength(0);
    expect(await tokenOf(t, id, 'p@example.com')).toMatchObject({ clickedAt: expect.any(Number) });
    vi.useRealTimers();

    // A rest of key 'old' created before 510 other editions still sees its arm.
    const [a1] = emailsIn('old', 'a', 1);
    await addSubscriber(t, a1);
    const oldArm = await plain(admin, 'old a', { audience: { segments: [], split: { key: 'old', arm: 'a' } } });
    await sendEdition(t, oldArm.id);
    await t.run(async (ctx) => {
      for (let i = 0; i < 510; i++) {
        await ctx.db.insert('newsletterEditions', {
          editionNumber: 0,
          title: `filler ${i}`,
          previewText: '',
          kind: 'plain',
          plain: { subject: 's', body: 'b' },
          contentFormat: 'raw',
          status: 'draft',
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    const rest = await plain(admin, 'old rest', { audience: { segments: [], split: { key: 'old', arm: 'rest' } } });
    await sendEdition(t, rest.id);
    expect(received(a1)).toBe(1);
  });

  it('isProBuyer fails closed when an address maps to more than one account', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'twin@example.com');
    await addSubscriber(t, 'solo@example.com');
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'twin@example.com', normalizedEmail: 'twin@example.com' });
      await ctx.db.insert('users', { email: 'twin+work@example.com', normalizedEmail: 'twin@example.com' });
    });
    const { id } = await plain(admin, 'E04', { audience: { segments: [], excludeProBuyers: true } });
    await sendEdition(t, id);
    expect(inbox.map((m) => m.to)).toEqual(['solo@example.com']);
  });

  it('Career Drop template editions refuse campaign filters', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const template = {
      title: 'Career Drop',
      previewText: 'p',
      tipOfTheWeek: { title: 't', content: 'c' },
      featuredResource: { title: 'r', description: 'd', url: '/recursos', type: 'guide' as const },
      motivationalQuote: { quote: 'q', author: 'a' },
    };
    await expect(
      admin.mutation(api.newsletterEditions.create, {
        ...template,
        audience: { segments: [], excludeProBuyers: true },
      }),
    ).rejects.toThrow(/only for plain editions/);
    const { id } = await admin.mutation(api.newsletterEditions.create, { ...template, audience: { segments: ['A'] } });
    await expect(
      admin.mutation(api.newsletterEditions.update, { id, audience: { segments: [], split: { key: 'x', arm: 'a' } } }),
    ).rejects.toThrow(/only for plain editions/);
  });

  it('liftSuppression finds a legacy mixed-case row', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const rowId = await addSubscriber(t, 'Legacy@Example.com', {
      deliverySuppressedAt: 1,
      deliverySuppressedReason: 'bounced',
    });
    expect(await admin.mutation(api.newsletterCampaign.liftSuppression, { email: 'legacy@example.com' })).toEqual({
      success: true,
      lifted: true,
      reminderAccounts: 0,
    });
    expect((await t.run((ctx) => ctx.db.get(rowId)))?.deliverySuppressedAt).toBeUndefined();
  });

  it('paces sends at about one a second by default, and previews 100 subscribers a page', () => {
    expect(DEFAULT_SEND_INTERVAL_MS).toBe(1000);
    expect(PREVIEW_PAGE_SIZE).toBe(100);
  });
});
