// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { splitBucketOf } from '../../../convex/lib/campaignAudience';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

const { batchSend, emailSend } = vi.hoisted(() => ({ batchSend: vi.fn(), emailSend: vi.fn() }));
vi.mock('resend', () => ({
  Resend: class {
    batch = { send: batchSend };
    emails = { send: emailSend };
  },
}));

type T = ReturnType<typeof makeConvexTest>;
type Client = ReturnType<T['withIdentity']>;
type SentEmail = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string;
  headers: Record<string, string>;
};

const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const DAY = 24 * 60 * 60 * 1000;

const TEMPLATE = {
  title: 'Career Drop',
  previewText: 'p',
  tipOfTheWeek: { title: 't', content: 'c' },
  featuredResource: { title: 'r', description: 'd', url: '/recursos', type: 'guide' as const },
  motivationalQuote: { quote: 'q', author: 'a' },
};

const E01 = {
  title: 'E01 · asunto A',
  subject: 'Hola, {nombre}: ¿qué te frena?',
  preheader: 'Cuatro minutos',
  body: 'Hola, {nombre}:\n\nHaz el diagnóstico: [aquí](/diagnostico?utm_source=newsletter&utm_campaign=bf&utm_content=e01a)\n\nLaura',
};

/**
 * What reached an inbox: template batches, plus single sends Resend really
 * accepted. The single-send fake behaves like Resend's idempotency: the same
 * key with the same payload replays the first answer (no second email); the
 * same key with another payload is a 409 `invalid_idempotent_request`.
 */
let inbox: SentEmail[] = [];
let acceptedKeys = new Map<string, { payload: string; id: string }>();
let sendCounter = 0;
async function resendFake(message: SentEmail, options?: { idempotencyKey?: string }) {
  const key = options?.idempotencyKey;
  const payload = JSON.stringify(message);
  const known = key ? acceptedKeys.get(key) : undefined;
  if (known) {
    return known.payload === payload
      ? { data: { id: known.id }, error: null, headers: null }
      : {
          data: null,
          error: { name: 'invalid_idempotent_request', statusCode: 409, message: 'key reused' },
          headers: null,
        };
  }
  const id = `msg-${message.to}-${++sendCounter}`;
  if (key) acceptedKeys.set(key, { payload, id });
  inbox.push(message);
  return { data: { id }, error: null, headers: null };
}
function clearSent() {
  inbox = [];
  batchSend.mockClear();
  emailSend.mockClear();
}
function sentEmails(): SentEmail[] {
  return [...batchSend.mock.calls.flatMap(([emails]) => emails as SentEmail[]), ...inbox];
}
const sentTo = () =>
  sentEmails()
    .map((e) => e.to)
    .sort();
const emailTo = (address: string) => {
  const email = sentEmails().find((e) => e.to === address);
  if (!email) throw new Error(`nothing was sent to ${address}`);
  return email;
};

/** Resend's batch response: one id per accepted email; permissive mode adds `errors`. */
async function accepted(emails: Array<{ to: string }>) {
  return { data: { data: emails.map((e) => ({ id: `msg-${e.to}` })) }, error: null };
}

/** A follow-up slot that is due now (what the scheduler would hand the job). */
const dueSlot = (t: T, email: string, editionId: Id<'newsletterEditions'>) =>
  t.run((ctx) =>
    ctx.db.insert('newsletterUnsubscribeTokens', {
      email,
      token: crypto.randomUUID(),
      createdAt: 1,
      used: false,
      editionId,
      automation: 'diagnosticFollowUp',
      followUpAttempts: 0,
    }),
  );
const slotIdOf = async (t: T, email: string) => {
  const slot = await t.run((ctx) =>
    ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_automation_email', (q) => q.eq('automation', 'diagnosticFollowUp').eq('email', email))
      .first(),
  );
  return slot!._id;
};

async function seedAdmin(t: T): Promise<Client> {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string });
}

async function addSubscriber(t: T, email: string, fields: Partial<Doc<'newsletterSubscribers'>> = {}) {
  return t.run((ctx) => ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented, ...fields }));
}

/** `count` addresses whose split bucket (seed `key`) is `arm`. */
function emailsIn(key: string, arm: 'a' | 'b' | 'rest', count: number, prefix: string = arm): string[] {
  const found: string[] = [];
  for (let i = 0; found.length < count; i++) {
    const email = `${prefix}${i}@example.com`;
    if (splitBucketOf(key, email) === arm) found.push(email);
  }
  return found;
}

async function sendEdition(t: T, editionId: Id<'newsletterEditions'>) {
  return t.action(internal.newsletterEditions.sendEdition, { editionId });
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  // No pause between single sends in tests.
  vi.stubEnv('RESEND_SEND_INTERVAL_MS', '0');
  batchSend.mockReset();
  batchSend.mockImplementation(accepted);
  inbox = [];
  acceptedKeys = new Map();
  emailSend.mockReset();
  emailSend.mockImplementation(resendFake);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('plain campaign editions', () => {
  it('every campaign function rejects anonymous and non-admin callers', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    const memberId = await t.run((ctx) => ctx.db.insert('users', { email: 'member@example.com' }));
    const member = t.withIdentity({ subject: memberId as string });
    const calls: Array<(c: Client | T) => Promise<unknown>> = [
      (c) => c.mutation(api.newsletterCampaign.createPlain, E01),
      (c) => c.mutation(api.newsletterCampaign.updatePlain, { id, subject: 'Hijacked' }),
      (c) => c.query(api.newsletterCampaign.previewEdition, { id }),
      (c) => c.action(api.newsletterCampaign.previewCampaignAudience, { editionId: id }),
      (c) => c.mutation(api.newsletterCampaign.sendTestTo, { id, email: 'victim@example.com' }),
      (c) => c.query(api.newsletterCampaign.getEditionStats, { ids: [id] }),
      (c) => c.query(api.newsletterCampaign.getDiagnosticFollowUp, {}),
      (c) =>
        c.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
          enabled: true,
          editionId: id,
          sendBefore: Date.now() + DAY,
        }),
    ];
    for (const call of calls) {
      await expect(call(t)).rejects.toThrow(/Not authenticated/);
      await expect(call(member)).rejects.toThrow(/Not authorized/);
    }
    expect(await t.run((ctx) => ctx.db.query('newsletterEditions').collect())).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query('newsletterUnsubscribeTokens').collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('newsletterAutomations').collect())).toHaveLength(0);
    expect(batchSend).not.toHaveBeenCalled();
    expect(emailSend).not.toHaveBeenCalled();
  });

  it('validates content and keeps template updates away from plain editions', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await expect(
      admin.mutation(api.newsletterCampaign.createPlain, { ...E01, body: '[x](http://insecure.example)' }),
    ).rejects.toThrow(/Enlace/);
    await expect(
      admin.mutation(api.newsletterCampaign.createPlain, {
        ...E01,
        sender: {
          fromName: 'Laura',
          fromAddress: 'ceo@evil.example' as 'laura@toptech.es',
          replyTo: 'laura@toptech.es',
        },
      }),
    ).rejects.toThrow();
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    await expect(admin.mutation(api.newsletterEditions.update, { id, title: 'x' })).rejects.toThrow(/plain edition/);
    await admin.mutation(api.newsletterCampaign.updatePlain, { id, preheader: null, subject: 'Nuevo asunto' });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      kind: 'plain',
      previewText: '',
      plain: { subject: 'Nuevo asunto', body: E01.body },
    });
  });

  it('sends the plain email with sender, Reply-To, text part, first name, unsubscribe link and headers', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    // Ana's subscription is her confirmed diagnostic opt-in: that lead's name is used.
    const anaId = await addSubscriber(t, 'ana@example.com', { source: 'diagnostic', confirmedAt: 2 });
    await addSubscriber(t, 'luis@example.com');
    await addSubscriber(t, 'anon@example.com');
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'luis@example.com', name: 'Luis Gómez' });
      const leadId = await ctx.db.insert('careerDiagnosticLeads', {
        name: 'ana maría',
        marketingOptIn: true,
        email: 'ana@example.com',
        formVersion: 'short-v1',
        answers: [],
        segment: 'A',
        score: 1,
        maxScore: 2,
        classification: 'warm',
        nextStep: 'cvRoast',
        origin: {},
        consentAt: 1,
        consentVersion: CONSENT_VERSION,
        locale: 'es',
        status: 'new',
        createdAt: 1,
      } as never);
      await ctx.db.patch(anaId, { diagnosticLeadId: leadId });
    });
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);

    await sendEdition(t, id);

    expect(sentTo()).toEqual(['ana@example.com', 'anon@example.com', 'luis@example.com']);
    const ana = emailTo('ana@example.com');
    expect(ana.from).toBe('Laura · TŌPTĒCH <laura@toptech.es>');
    expect(ana.replyTo).toBe('laura@toptech.es');
    expect(ana.subject).toBe('Hola, Ana: ¿qué te frena?');
    expect(ana.text).toContain('Hola, Ana:');
    expect(ana.html).toContain('utm_source=newsletter&amp;utm_campaign=bf&amp;utm_content=e01a');
    expect(ana.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const token = /token=([\w-]+)/.exec(ana.headers['List-Unsubscribe'])?.[1];
    expect(ana.html).toContain(`/unsubscribe?token=${token}`);
    expect(ana.text).toContain(`/unsubscribe?token=${token}`);
    expect(emailTo('luis@example.com').subject).toBe('Hola, Luis: ¿qué te frena?');
    expect(emailTo('anon@example.com').subject).toBe('Hola: ¿qué te frena?');
    expect(emailTo('anon@example.com').text.startsWith('Hola:\n\n')).toBe(true);
    // Real sends keep the idempotency key and permissive mode.
    // One send per recipient, keyed by the edition and the delivery token only.
    expect(emailSend).toHaveBeenCalledTimes(3);
    expect(emailSend.mock.calls[0][1]).toEqual({
      idempotencyKey: expect.stringMatching(new RegExp(`^campaign-${id}-`)),
    });
    // Resend's id is kept per delivery, for the webhook.
    const delivery = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', id).eq('email', 'ana@example.com'))
        .first(),
    );
    expect(delivery).toMatchObject({
      resendMessageId: expect.stringMatching(/^msg-ana@example\.com-/),
      deliveredAt: expect.any(Number),
    });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'sent',
      recipientCount: 3,
    });
  });

  it('previews exactly what a recipient gets', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    const preview = await admin.query(api.newsletterCampaign.previewEdition, { id, sampleName: 'marta' });
    expect(preview).toMatchObject({
      subject: 'Hola, Marta: ¿qué te frena?',
      replyTo: 'laura@toptech.es',
      firstName: 'Marta',
    });
    expect((await admin.query(api.newsletterCampaign.previewEdition, { id })).subject).toBe('Hola: ¿qué te frena?');
  });
});

describe('campaign audience filters', () => {
  it('splits 25 / 25 / 50 deterministically, freezes arms when scheduled, and the rest takes later signups', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const armA = emailsIn('e01', 'a', 3);
    const armB = emailsIn('e01', 'b', 3);
    const rest = emailsIn('e01', 'rest', 4);
    for (const email of [...armA, ...armB, ...rest]) await addSubscriber(t, email);

    // The split is close to 25/25/50 on a large sample.
    const sample = Array.from({ length: 4000 }, (_, i) => splitBucketOf('e01', `user${i}@example.com`));
    const share = (arm: string) => sample.filter((bucket) => bucket === arm).length / sample.length;
    expect(share('a')).toBeGreaterThan(0.22);
    expect(share('a')).toBeLessThan(0.28);
    expect(share('b')).toBeGreaterThan(0.22);
    expect(share('b')).toBeLessThan(0.28);

    const create = (arm: 'a' | 'b' | 'rest', subject: string) =>
      admin.mutation(api.newsletterCampaign.createPlain, {
        ...E01,
        title: `E01 ${arm}`,
        subject,
        audience: { segments: [], split: { key: 'e01', arm } },
      });
    const a = await create('a', 'Asunto A');
    const b = await create('b', 'Asunto B');
    const restEdition = await create('rest', 'Asunto ganador');
    for (const edition of [a, b]) {
      await admin.mutation(api.newsletterEditions.schedule, { id: edition.id, scheduledFor: Date.now() + DAY });
    }
    expect(await admin.query(api.newsletterEditions.getById, { id: a.id })).toMatchObject({
      splitFrozenAt: expect.any(Number),
    });

    // Subscribes after the arms froze, into bucket a: not in arm A, but in the rest.
    const [late] = emailsIn('e01', 'a', 1, 'late');
    await addSubscriber(t, late, { subscribedAt: Date.now() + 60_000 });

    expect(await admin.action(api.newsletterCampaign.previewCampaignAudience, { editionId: a.id })).toMatchObject({
      recipients: 3,
      excludedBy: { split: 8 },
    });

    await sendEdition(t, a.id);
    expect(sentTo()).toEqual([...armA].sort());
    clearSent();
    await sendEdition(t, b.id);
    expect(sentTo()).toEqual([...armB].sort());
    clearSent();
    await sendEdition(t, restEdition.id);
    expect(sentTo()).toEqual([...rest, late].sort());
    expect(emailTo(late).subject).toBe('Asunto ganador');
  });

  it('E02: who received any E01 edition, without a diagnostic, excluding Pro buyers and suppressed addresses', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of [
      'got@example.com',
      'diag@example.com',
      'pro@example.com',
      'active-plan@example.com',
      'bounced@example.com',
      'never@example.com',
    ]) {
      await addSubscriber(t, email);
    }
    await t.run(async (ctx) => {
      await ctx.db.patch(
        (await ctx.db
          .query('newsletterSubscribers')
          .withIndex('by_email', (q) => q.eq('email', 'bounced@example.com'))
          .first())!._id,
        { deliverySuppressedAt: 1, deliverySuppressedReason: 'bounced' },
      );
      const pro = await ctx.db.insert('users', { email: 'pro@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId: pro,
        planCode: 'pro_3m_150',
        status: 'expired',
        createdAt: 1,
        updatedAt: 1,
      } as never);
      const abandoned = await ctx.db.insert('users', { email: 'never@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId: abandoned,
        planCode: 'pro_3m_150',
        status: 'incomplete',
        createdAt: 1,
        updatedAt: 1,
      } as never);
      const plan = await ctx.db.insert('users', { email: 'active-plan@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId: plan,
        planCode: 'premium_3m_oneoff',
        status: 'active',
        expiresAt: Date.now() + 30 * DAY,
        createdAt: 1,
        updatedAt: 1,
      } as never);
      await ctx.db.insert('careerDiagnosticLeads', {
        name: 'Diana',
        email: 'diag@example.com',
        formVersion: 'short-v1',
        answers: [],
        segment: 'B',
        score: 1,
        maxScore: 2,
        classification: 'warm',
        nextStep: 'cvRoast',
        origin: {},
        consentAt: 1,
        consentVersion: CONSENT_VERSION,
        locale: 'es',
        status: 'new',
        createdAt: 1,
      } as never);
    });
    // "E01": delivered to everyone but never@ (who joined after it).
    const e01 = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    await t.run(async (ctx) => {
      for (const email of [
        'got@example.com',
        'diag@example.com',
        'pro@example.com',
        'active-plan@example.com',
        'bounced@example.com',
      ]) {
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email,
          token: `t-${email}`,
          createdAt: 1,
          used: false,
          editionId: e01.id,
          deliveredAt: 1,
        });
      }
    });
    const e02 = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...E01,
      title: 'E02',
      audience: { segments: [], receivedEditionIds: [e01.id], withoutDiagnostic: true, excludeProBuyers: true },
    });

    expect(await admin.action(api.newsletterCampaign.previewCampaignAudience, { editionId: e02.id })).toMatchObject({
      recipients: 1,
      excludedBy: { suppressed: 1, receivedEdition: 1, withoutDiagnostic: 1, excludeProBuyers: 2 },
    });
    await sendEdition(t, e02.id);
    expect(sentTo()).toEqual(['got@example.com']);
  });

  it('refuses a received-edition filter naming an unknown edition', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    await admin.mutation(api.newsletterEditions.deleteEdition, { id });
    await expect(
      admin.mutation(api.newsletterCampaign.createPlain, {
        ...E01,
        audience: { segments: [], receivedEditionIds: [id] },
      }),
    ).rejects.toThrow(/no encontrada/);
  });
});

describe('single-address test send', () => {
  it('sends only to that address, with a working unsubscribe link that changes nothing', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'laura@example.com');
    await addSubscriber(t, 'other@example.com');
    await t.run((ctx) => ctx.db.insert('users', { email: 'laura@example.com', name: 'Laura Pérez' }));
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);

    await expect(admin.mutation(api.newsletterCampaign.sendTestTo, { id, email: 'not-an-email' })).rejects.toThrow(
      /Email/,
    );
    vi.useFakeTimers();
    await admin.mutation(api.newsletterCampaign.sendTestTo, { id, email: 'Laura@Example.com' });
    vi.runAllTimers();
    await t.finishInProgressScheduledFunctions();
    vi.useRealTimers();

    expect(sentTo()).toEqual(['laura@example.com']);
    const email = emailTo('laura@example.com');
    expect(email.subject).toBe('Hola, Laura: ¿qué te frena?');
    expect(emailSend.mock.calls[0][1]).toBeUndefined();
    const token = /token=([\w-]+)/.exec(email.headers['List-Unsubscribe'])![1];
    expect(email.html).toContain(token);

    expect(await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token })).toMatchObject({ success: true });
    const row = await t.run((ctx) =>
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'laura@example.com'))
        .first(),
    );
    expect(row?.status).toBe('active');
    // Not a delivery: the real send still reaches the address.
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({ status: 'draft' });
    clearSent();
    await sendEdition(t, id);
    expect(sentTo()).toEqual(['laura@example.com', 'other@example.com']);
  });
});

describe('diagnostic follow-up automation (E03)', () => {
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
  const followUps = (t: T) =>
    t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter(
        (f) => f.name === 'newsletterCampaign:sendDiagnosticFollowUp',
      ),
    );

  beforeEach(() => {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
  });

  async function setup(t: T) {
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...E01,
      title: 'E03',
      subject: '{nombre}, tu plan Pro',
    });
    return { admin, id };
  }

  it('is off by default: a diagnostic schedules nothing', async () => {
    const t = makeConvexTest();
    const { admin } = await setup(t);
    expect(await admin.query(api.newsletterCampaign.getDiagnosticFollowUp, {})).toMatchObject({ enabled: false });
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    expect(await followUps(t)).toHaveLength(0);
  });

  it('when on, sends the edition 24 h after the diagnostic, once, only to consented non-buyers before the deadline', async () => {
    const t = makeConvexTest();
    const { admin, id } = await setup(t);
    await expect(
      admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
        enabled: true,
        editionId: id,
        sendBefore: Date.now() - 1,
      }),
    ).rejects.toThrow(/futuro/);
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + 5 * DAY,
    });
    // The automation's edition is never broadcast.
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id, scheduledFor: Date.now() + DAY }),
    ).rejects.toThrow(/automation/);
    await expect(admin.mutation(api.newsletterEditions.sendNow, { id })).rejects.toThrow(/automation/);

    const anaId = await addSubscriber(t, 'ana@example.com', { source: 'diagnostic', confirmedAt: 2 });
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    // Her subscription is the one that diagnostic confirmed.
    await t.run(async (ctx) => {
      const first = await ctx.db
        .query('careerDiagnosticLeads')
        .withIndex('by_email', (q) => q.eq('email', 'ana@example.com'))
        .first();
      await ctx.db.patch(anaId, { diagnosticLeadId: first!._id });
    });
    // A second diagnostic the same day schedules no second follow-up.
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    expect(await followUps(t)).toHaveLength(1);
    const [scheduled] = await followUps(t);
    expect(scheduled.scheduledTime - Date.now()).toBeGreaterThan(DAY - 60_000);

    const anaSlot = await slotIdOf(t, 'ana@example.com');
    // Run before the slot is due (a duplicate job, a skewed clock): nothing goes out.
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: anaSlot })).toEqual({
      sent: false,
      reason: 'notDue',
    });
    expect(emailSend).not.toHaveBeenCalled();
    // 24 h later the job runs and sends it.
    vi.useFakeTimers({ now: Date.now() + DAY + 60_000 });
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: anaSlot })).toEqual({
      sent: true,
    });
    expect(sentTo()).toEqual(['ana@example.com']);
    expect(emailTo('ana@example.com').subject).toBe('Ana, tu plan Pro');
    expect(emailSend.mock.calls[0][1]).toEqual({
      idempotencyKey: expect.stringMatching(new RegExp(`^campaign-${id}-`)),
    });
    // Idempotent: a second run of the same slot does not send it again.
    expect(await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: anaSlot })).toEqual({
      sent: false,
      reason: 'alreadySent',
    });
    expect(emailSend).toHaveBeenCalledTimes(1);

    // Not subscribed (or only pending): nothing.
    await addSubscriber(t, 'pending@example.com', { status: 'pending' });
    expect(
      await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, {
        slotId: await dueSlot(t, 'pending@example.com', id),
      }),
    ).toMatchObject({
      reason: 'notSubscribed',
    });
    // Bought Pro since: nothing.
    await addSubscriber(t, 'buyer@example.com');
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'buyer@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
      } as never);
    });
    expect(
      await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, {
        slotId: await dueSlot(t, 'buyer@example.com', id),
      }),
    ).toMatchObject({
      reason: 'proBuyer',
    });
    // Past the deadline: nothing.
    await addSubscriber(t, 'late@example.com');
    vi.useFakeTimers({ now: Date.now() + 6 * DAY });
    expect(
      await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, {
        slotId: await dueSlot(t, 'late@example.com', id),
      }),
    ).toMatchObject({
      reason: 'pastDeadline',
    });
    vi.useRealTimers();
    // Switched off: nothing.
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: false });
    expect(
      await t.action(internal.newsletterCampaign.sendDiagnosticFollowUp, {
        slotId: await dueSlot(t, 'off@example.com', id),
      }),
    ).toMatchObject({
      reason: 'disabled',
    });
    expect(emailSend).toHaveBeenCalledTimes(1);
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [id] })).toMatchObject([
      { accepted: 1, delivered: 0 },
    ]);
  });

  it('needs a plain draft edition', async () => {
    const t = makeConvexTest();
    const { admin, id } = await setup(t);
    await admin.mutation(api.newsletterEditions.schedule, { id, scheduledFor: Date.now() + DAY });
    await expect(
      admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
        enabled: true,
        editionId: id,
        sendBefore: Date.now() + DAY,
      }),
    ).rejects.toThrow(/borrador/);
    await expect(admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true })).rejects.toThrow(
      /edición/,
    );
  });
});

describe('review round 1', () => {
  const lead = (email: string, name: string, marketingOptIn = true) =>
    ({
      name,
      email,
      marketingOptIn,
      formVersion: 'short-v1',
      answers: [],
      segment: 'A',
      score: 1,
      maxScore: 2,
      classification: 'warm',
      nextStep: 'cvRoast',
      origin: {},
      consentAt: 1,
      consentVersion: CONSENT_VERSION,
      locale: 'es',
      status: 'new',
      createdAt: 1,
    }) as never;

  it('switches the follow-up off even when its edition is gone, and protects linked or referenced editions', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + DAY * 3,
    });
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id })).rejects.toThrow(/automation/);

    const target = await admin.mutation(api.newsletterCampaign.createPlain, { ...E01, title: 'E01 rest' });
    await admin.mutation(api.newsletterCampaign.createPlain, {
      ...E01,
      title: 'E02',
      audience: { segments: [], receivedEditionIds: [target.id] },
    });
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id: target.id })).rejects.toThrow(
      /receivedEditionIds/,
    );

    await t.run((ctx) => ctx.db.delete(id));
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: false });
    expect(await admin.query(api.newsletterCampaign.getDiagnosticFollowUp, {})).toMatchObject({ enabled: false });
  });

  it('A/B: a late confirmation and an arm that never went out both reach the rest; the rest waits for scheduled arms', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [early, late] = emailsIn('k1', 'a', 2);
    const [bMember] = emailsIn('k1', 'b', 1);
    const [restMember] = emailsIn('k1', 'rest', 1);
    await addSubscriber(t, early, { confirmedAt: 5 });
    // Signed up long ago but still pending when arm A goes out.
    const lateId = await addSubscriber(t, late, { status: 'pending', subscribedAt: 1 });
    await addSubscriber(t, bMember);
    await addSubscriber(t, restMember);
    const mk = (arm: 'a' | 'b' | 'rest') =>
      admin.mutation(api.newsletterCampaign.createPlain, {
        ...E01,
        title: `k1 ${arm}`,
        subject: `Asunto ${arm}`,
        audience: { segments: [], split: { key: 'k1', arm } },
      });
    const a = await mk('a');
    // Arm b is created but never scheduled or sent.
    const b = await mk('b');
    const rest = await mk('rest');
    await admin.mutation(api.newsletterEditions.schedule, { id: a.id, scheduledFor: Date.now() + DAY });

    // The rest refuses to go while arm A is still scheduled.
    await sendEdition(t, rest.id);
    expect(emailSend).not.toHaveBeenCalled();
    expect(await admin.query(api.newsletterEditions.getById, { id: rest.id })).toMatchObject({ status: 'failed' });

    await sendEdition(t, a.id);
    expect(sentTo()).toEqual([early]);

    // Confirms after arm A went out: consent since now, so not in arm A; the rest takes them.
    await t.run((ctx) => ctx.db.patch(lateId, { status: 'active', confirmedAt: Date.now() + 1000 }));
    clearSent();
    // Arm b never went out: it is abandoned, so the rest takes its bucket.
    await admin.mutation(api.newsletterCampaign.abandonArm, { id: b.id });
    await sendEdition(t, rest.id);
    expect(sentTo()).toEqual([late, bMember, restMember].sort());
  });

  it('a retried batch renders the same bytes under the same idempotency key, even if the name changed meanwhile', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'ana@example.com');
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'ana@example.com', name: 'Ana' }));
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    emailSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'internal_server_error', statusCode: 500, message: 'try later' },
      headers: null,
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sendEdition(t, id);
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({ status: 'failed' });

    await t.run((ctx) => ctx.db.patch(userId, { name: 'Anabel' }));
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    const [first, retry] = emailSend.mock.calls;
    expect(retry[0]).toEqual(first[0]);
    expect(retry[1].idempotencyKey).toBe(first[1].idempotencyKey);
    expect((retry[0] as SentEmail).subject).toBe('Hola, Ana: ¿qué te frena?');
    vi.restoreAllMocks();
  });

  it('plain editions take no Career Drop number, nor do their duplicates', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const template = {
      title: 'Career Drop',
      previewText: 'p',
      tipOfTheWeek: { title: 't', content: 'c' },
      featuredResource: { title: 'r', description: 'd', url: '/recursos', type: 'guide' as const },
      motivationalQuote: { quote: 'q', author: 'a' },
    };
    expect((await admin.mutation(api.newsletterEditions.create, template)).editionNumber).toBe(1);
    const plain = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    expect(plain.editionNumber).toBe(0);
    expect((await admin.mutation(api.newsletterEditions.duplicateAsDraft, { id: plain.id })).editionNumber).toBe(0);
    expect(await admin.query(api.newsletterEditions.getNextEditionNumber, {})).toBe(2);
    expect((await admin.mutation(api.newsletterEditions.create, template)).editionNumber).toBe(2);
  });

  it('{nombre}: the account name first; a lead name only for its confirmed diagnostic subscription', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'both@example.com', { source: 'diagnostic', confirmedAt: 2 });
    await addSubscriber(t, 'footer@example.com');
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'both@example.com', name: 'Beatriz Ruiz' });
      await ctx.db.insert('careerDiagnosticLeads', lead('both@example.com', 'Bea'));
      // A diagnostic typed on the public form, but the address subscribed through the footer.
      await ctx.db.insert('careerDiagnosticLeads', lead('footer@example.com', 'Impostor'));
    });
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    await sendEdition(t, id);
    expect(emailTo('both@example.com').subject).toBe('Hola, Beatriz: ¿qué te frena?');
    expect(emailTo('footer@example.com').subject).toBe('Hola: ¿qué te frena?');
  });

  it('template batches keep Resend ids only when they map one to one, with a refused address in the middle', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of ['m1@example.com', 'm2@example.com', 'm3@example.com']) await addSubscriber(t, email);
    const { id } = await admin.mutation(api.newsletterEditions.create, TEMPLATE);
    batchSend.mockImplementationOnce(async (emails: Array<{ to: string }>) => {
      const refused = emails.findIndex((e) => e.to === 'm2@example.com');
      return {
        data: {
          data: emails.filter((_, i) => i !== refused).map((e) => ({ id: `id-${e.to}` })),
          errors: [{ index: refused, message: 'invalid recipient' }],
        },
        error: null,
      };
    });
    await sendEdition(t, id);
    const tokens = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', id))
        .collect(),
    );
    const byEmail = Object.fromEntries(tokens.map((row) => [row.email, row]));
    expect(byEmail['m1@example.com']).toMatchObject({ resendMessageId: 'id-m1@example.com' });
    expect(byEmail['m3@example.com']).toMatchObject({ resendMessageId: 'id-m3@example.com' });
    expect(byEmail['m2@example.com']).toMatchObject({ skipReason: 'invalid recipient' });
    expect(byEmail['m2@example.com'].resendMessageId).toBeUndefined();

    // Ambiguous answer (more ids than accepted emails): no id is stored.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await addSubscriber(t, 'm4@example.com');
    const second = await admin.mutation(api.newsletterEditions.create, { ...TEMPLATE, title: 'second' });
    batchSend.mockImplementationOnce(async (emails: Array<{ to: string }>) => ({
      data: { data: [...emails, { to: 'extra' }].map((e) => ({ id: `id-${e.to}` })) },
      error: null,
    }));
    await sendEdition(t, second.id);
    const stored = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', second.id))
        .collect(),
    );
    expect(stored.every((row) => row.resendMessageId === undefined && row.deliveredAt !== undefined)).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/ids not stored/));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('@example.com');
    warn.mockRestore();
  });

  it('a replaced automation edition that reached someone can never be broadcast; one that did not is a draft again', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const used = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    const unused = await admin.mutation(api.newsletterCampaign.createPlain, { ...E01, title: 'unused' });
    const next = await admin.mutation(api.newsletterCampaign.createPlain, { ...E01, title: 'next' });
    const sendBefore = Date.now() + DAY * 3;
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: used.id,
      sendBefore,
    });
    await t.run((ctx) => ctx.db.patch(used.id, { recipientCount: 1 }));
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: unused.id });
    await expect(admin.mutation(api.newsletterEditions.sendNow, { id: used.id })).rejects.toThrow(/automation/);
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: next.id });
    expect((await admin.query(api.newsletterEditions.getById, { id: unused.id }))?.automation).toBeUndefined();
  });

  it('refuses an A/B split on the automation edition', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const split = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...E01,
      audience: { segments: [], split: { key: 'x', arm: 'a' } },
    });
    await expect(
      admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
        enabled: true,
        editionId: split.id,
        sendBefore: Date.now() + DAY * 3,
      }),
    ).rejects.toThrow(/A\/B/);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + DAY * 3,
    });
    await expect(
      admin.mutation(api.newsletterCampaign.updatePlain, {
        id,
        audience: { segments: [], split: { key: 'x', arm: 'b' } },
      }),
    ).rejects.toThrow(/A\/B/);
  });

  it('saving the same audience keeps the arm frozen; a changed one unfreezes it', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const audience = { segments: [], split: { key: 'k2', arm: 'a' as const } };
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...E01, audience });
    await admin.mutation(api.newsletterEditions.schedule, { id, scheduledFor: Date.now() + DAY });
    const frozen = (await admin.query(api.newsletterEditions.getById, { id }))?.splitFrozenAt;
    expect(frozen).toEqual(expect.any(Number));
    await admin.mutation(api.newsletterCampaign.updatePlain, { id, title: 'Otro título', audience });
    expect((await admin.query(api.newsletterEditions.getById, { id }))?.splitFrozenAt).toBe(frozen);
    await admin.mutation(api.newsletterCampaign.updatePlain, { id, audience: { ...audience, excludeProBuyers: true } });
    expect((await admin.query(api.newsletterEditions.getById, { id }))?.splitFrozenAt).toBeUndefined();
  });

  it('suppression: an admin can lift it, a renewed opt-in clears it, and segment counts leave it out', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'kept@example.com', { diagnosticSegment: 'C' });
    await addSubscriber(t, 'bounced@example.com', {
      diagnosticSegment: 'C',
      deliverySuppressedAt: 1,
      deliverySuppressedReason: 'bounced',
    });
    expect(await admin.query(api.newsletterEditions.previewAudience, {})).toMatchObject({
      recipients: 1,
      bySegment: { C: 1 },
    });

    await expect(t.mutation(api.newsletterCampaign.liftSuppression, { email: 'bounced@example.com' })).rejects.toThrow(
      /Not authenticated/,
    );
    expect(await admin.mutation(api.newsletterCampaign.liftSuppression, { email: 'Bounced@Example.com' })).toEqual({
      success: true,
      lifted: true,
      reminderAccounts: 0,
    });
    expect(await admin.query(api.newsletterEditions.previewAudience, {})).toMatchObject({
      recipients: 2,
      bySegment: { C: 2 },
    });

    // A verified account opting in again clears a bounce (not a complaint, item below).
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'back@example.com' });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'google', providerAccountId: 'g-1' } as never);
      await ctx.db.insert('newsletterSubscribers', {
        email: 'back@example.com',
        subscribedAt: 1,
        status: 'unsubscribed',
        deliverySuppressedAt: 1,
        deliverySuppressedReason: 'bounced',
      });
      return id;
    });
    await t.withIdentity({ subject: userId as string }).mutation(api.newsletter.subscribeSelf, {});
    const row = await t.run((ctx) =>
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'back@example.com'))
        .first(),
    );
    expect(row).toMatchObject({ status: 'active' });
    expect(row?.deliverySuppressedAt).toBeUndefined();
  });

  it('admin test sends of a plain edition carry the [TEST] prefix', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...E01, subject: 'Asunto fijo' });
    await t.action(internal.newsletterEditions.sendEditionToAdmins, { editionId: id });
    expect(emailTo('admin@example.com').subject).toBe('[TEST] Asunto fijo');
  });

  it('refuses a subject that is empty without a first name', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await expect(admin.mutation(api.newsletterCampaign.createPlain, { ...E01, subject: '{nombre}' })).rejects.toThrow(
      /vacío/,
    );
    await expect(
      admin.mutation(api.newsletterCampaign.createPlain, { ...E01, subject: ' , {nombre}' }),
    ).rejects.toThrow(/vacío/);
  });

  it('counts an audience larger than one preview page', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 450; i++) {
        await ctx.db.insert('newsletterSubscribers', { email: `p${i}@example.com`, subscribedAt: 1, ...consented });
      }
    });
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, E01);
    expect(await admin.action(api.newsletterCampaign.previewCampaignAudience, { editionId: id })).toMatchObject({
      recipients: 450,
      active: 450,
    });
  });
});
