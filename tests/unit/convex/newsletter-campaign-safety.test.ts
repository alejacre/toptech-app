// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { audienceChanged, splitBucketOf } from '../../../convex/lib/campaignAudience';
import { describeError } from '../../../convex/lib/logSafe';
import { makeConvexTest, TEST_BRIDGE_SECRET } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/**
 * Campaign sends: an A/B test never sends two subjects to one
 * person, an unknown send outcome never becomes a second email, and the
 * diagnostic follow-up recovers (or lets go) cleanly.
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
type Message = { to: string; subject: string; html: string };
type Answer = {
  data: { id: string } | null;
  error: { name: string; statusCode: number | null; message: string } | null;
  headers: Record<string, string> | null;
};

/** Resend's idempotency: same key and payload replays the first answer; same key, other payload, 409. */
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
const serverError: Answer = {
  data: null,
  error: { name: 'internal_server_error', statusCode: 500, message: 'later' },
  headers: null,
};
const received = (address: string, subjectPart = '') =>
  inbox.filter((m) => m.to === address && m.subject.includes(subjectPart)).length;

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
function emailsIn(key: string, arm: 'a' | 'b' | 'rest', count: number, prefix: string = arm): string[] {
  const found: string[] = [];
  for (let i = 0; found.length < count; i++) {
    const email = `${prefix}${i}@example.com`;
    if (splitBucketOf(key, email) === arm) found.push(email);
  }
  return found;
}
const arm = (admin: Client, key: string, which: 'a' | 'b' | 'rest') =>
  admin.mutation(api.newsletterCampaign.createPlain, {
    ...BODY,
    title: `${key} ${which}`,
    subject: `Asunto ${which}`,
    audience: { segments: [], split: { key, arm: which } },
  });
/** Letters only, as `{nombre}` accepts: Personaaa, Personaab… */
const nameOf = (i: number) =>
  `Persona${'abcdefghijklmnopqrstuvwxyz'[Math.floor(i / 26) % 26]}${'abcdefghijklmnopqrstuvwxyz'[i % 26]}`;
const edition = async (t: T, id: Id<'newsletterEditions'>) => (await t.run((ctx) => ctx.db.get(id)))!;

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

describe('A/B lifecycle', () => {
  it('a failed arm blocks the rest; with unresolved attempts it cannot be abandoned, only retried; then nobody gets two', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [a1, a2] = emailsIn('k', 'a', 2);
    const [r1] = emailsIn('k', 'rest', 1);
    for (const email of [a1, a2, r1]) await addSubscriber(t, email);
    const a = await arm(admin, 'k', 'a');
    const rest = await arm(admin, 'k', 'rest');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Arm A reaches the first of its bucket, then Resend fails on the second.
    emailSend.mockImplementationOnce(resendFake).mockResolvedValueOnce(serverError);
    await sendEdition(t, a.id);
    expect((await edition(t, a.id)).status).toBe('failed');
    expect(inbox).toHaveLength(1);

    // The rest refuses while arm A is failed.
    await sendEdition(t, rest.id);
    expect(inbox).toHaveLength(1);
    expect((await edition(t, rest.id)).sendError).toMatch(/retry or abandon/);
    // The second send was attempted and its answer is unknown: no abandoning.
    await expect(admin.mutation(api.newsletterCampaign.abandonArm, { id: a.id })).rejects.toThrow(
      /retry it with sendNow first/,
    );

    await admin.mutation(api.newsletterEditions.sendNow, { id: a.id });
    await sendEdition(t, a.id);
    expect((await edition(t, a.id)).status).toBe('sent');
    await admin.mutation(api.newsletterEditions.sendNow, { id: rest.id });
    await sendEdition(t, rest.id);
    for (const email of [a1, a2, r1]) expect(received(email)).toBe(1);
  });

  it('an abandoned arm that never sent hands its bucket to the rest and never sends', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [a1] = emailsIn('kx', 'a', 1);
    const [r1] = emailsIn('kx', 'rest', 1);
    for (const email of [a1, r1]) await addSubscriber(t, email);
    const a = await arm(admin, 'kx', 'a');
    const rest = await arm(admin, 'kx', 'rest');
    await admin.mutation(api.newsletterEditions.schedule, { id: a.id, scheduledFor: Date.now() + DAY });
    await admin.mutation(api.newsletterCampaign.abandonArm, { id: a.id });
    await sendEdition(t, rest.id);
    expect(inbox.map((m) => m.to).sort()).toEqual([a1, r1].sort());
    await expect(admin.mutation(api.newsletterEditions.sendNow, { id: a.id })).rejects.toThrow(/abandonado/);
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: a.id, scheduledFor: Date.now() + DAY }),
    ).rejects.toThrow(/abandoned/);
    await sendEdition(t, a.id);
    expect(received(a1)).toBe(1);
  });

  it('an arm cannot be scheduled or sent once the rest started, and a second rest skips who the first reached', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [a1] = emailsIn('k2', 'a', 1);
    const [r1, r2] = emailsIn('k2', 'rest', 2);
    for (const email of [a1, r1, r2]) await addSubscriber(t, email);
    const rest = await arm(admin, 'k2', 'rest');
    await sendEdition(t, rest.id);
    expect(inbox.map((m) => m.to).sort()).toEqual([a1, r1, r2].sort());
    // An arm written after the rest went out.
    const lateArm = await arm(admin, 'k2', 'a');

    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: lateArm.id, scheduledFor: Date.now() + DAY }),
    ).rejects.toThrow(/rest of this A\/B test has already started/);
    await sendEdition(t, lateArm.id);
    expect(inbox).toHaveLength(3);

    // Defence in depth: another edition of the key never reaches the same people.
    const secondRest = await arm(admin, 'k2', 'rest');
    await addSubscriber(t, 'newcomer@example.com');
    await sendEdition(t, secondRest.id);
    expect(inbox.slice(3).map((m) => m.to)).toEqual(['newcomer@example.com']);
  });

  it('refuses to delete a sent arm or one sharing its key, and refuses to duplicate an arm', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, emailsIn('k3', 'a', 1)[0]);
    const a = await arm(admin, 'k3', 'a');
    const b = await arm(admin, 'k3', 'b');
    await sendEdition(t, a.id);
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id: a.id })).rejects.toThrow(/already reached/);
    await expect(admin.mutation(api.newsletterEditions.deleteEdition, { id: b.id })).rejects.toThrow(
      /share this A\/B test key/,
    );
    // A copy of an arm would broadcast to the whole audience: refused.
    await expect(admin.mutation(api.newsletterEditions.duplicateAsDraft, { id: a.id })).rejects.toThrow(
      /cannot be duplicated/,
    );
  });

  it('abandonArm is admin-only and only for an unsent a/b arm', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const a = await arm(admin, 'k4', 'a');
    const rest = await arm(admin, 'k4', 'rest');
    const memberId = await t.run((ctx) => ctx.db.insert('users', { email: 'member@example.com' }));
    await expect(t.mutation(api.newsletterCampaign.abandonArm, { id: a.id })).rejects.toThrow(/Not authenticated/);
    await expect(
      t.withIdentity({ subject: memberId as string }).mutation(api.newsletterCampaign.abandonArm, { id: a.id }),
    ).rejects.toThrow(/Not authorized/);
    await expect(admin.mutation(api.newsletterCampaign.abandonArm, { id: rest.id })).rejects.toThrow(
      /Only an A\/B arm/,
    );
    expect(await admin.mutation(api.newsletterCampaign.abandonArm, { id: a.id })).toEqual({
      success: true,
      abandoned: true,
    });
  });
});

describe('unknown send outcomes', () => {
  it('accepted-then-lost: the retry neither duplicates nor reaches who unsubscribed; edits are refused once claimed', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of ['lost@example.com', 'leaves@example.com', 'stays@example.com']) await addSubscriber(t, email);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: 'E01',
      subject: 'Asunto',
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Resend accepts the first email but the answer never arrives.
    emailSend.mockImplementationOnce(async (message: Message, options?: { idempotencyKey?: string }) => {
      await resendFake(message, options);
      throw new Error('socket hang up');
    });
    await sendEdition(t, id);
    expect((await edition(t, id)).status).toBe('failed');
    expect(inbox.map((m) => m.to)).toEqual(['lost@example.com']);

    await expect(admin.mutation(api.newsletterCampaign.updatePlain, { id, subject: 'Otro asunto' })).rejects.toThrow(
      /already started/,
    );
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'leaves@example.com'))
        .first();
      await ctx.db.patch(row!._id, { status: 'unsubscribed', unsubscribedAt: Date.now() });
    });
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);

    expect(received('lost@example.com')).toBe(1);
    expect(received('stays@example.com')).toBe(1);
    expect(received('leaves@example.com')).toBe(0);
    expect(await edition(t, id)).toMatchObject({ status: 'sent', recipientCount: 2 });
  });

  it('a 409 for a key already used counts as delivered, without a second email', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'one@example.com');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'x', subject: 'Asunto' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    emailSend.mockImplementationOnce(async (message: Message, options?: { idempotencyKey?: string }) => {
      await resendFake(message, options);
      throw new Error('timeout');
    });
    await sendEdition(t, id);
    // The stored content drifts (no admin path allows it; a defect would): same key, other payload.
    await t.run(async (ctx) => {
      const stored = await ctx.db.get(id);
      await ctx.db.patch(id, { plain: { ...stored!.plain!, subject: 'Cambiado' } });
    });
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    expect(received('one@example.com')).toBe(1);
    expect(await edition(t, id)).toMatchObject({ status: 'sent', recipientCount: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^1 plain sends answered 409 invalid_idempotent_request/));
  });

  it('three refusals in a row with no success stop the send and skip nobody', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const email of ['r1@example.com', 'r2@example.com', 'r3@example.com', 'r4@example.com'])
      await addSubscriber(t, email);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'x', subject: 'Asunto' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    emailSend.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', statusCode: 403, message: 'The toptech.es domain is not verified' },
      headers: null,
    });
    await sendEdition(t, id);
    const stopped = await edition(t, id);
    expect(stopped.status).toBe('failed');
    expect(stopped.skippedCount ?? 0).toBe(0);
    emailSend.mockImplementation(resendFake);
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    expect(inbox).toHaveLength(4);
  });

  it('waits and retries on a 429, and logs errors without addresses', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'slow@example.com');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title: 'x', subject: 'Asunto' });
    emailSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' },
      headers: { 'retry-after': '1' },
    });
    await sendEdition(t, id);
    expect(received('slow@example.com')).toBe(1);
    expect(
      describeError({ name: 'validation_error', statusCode: 422, message: 'Invalid `to` field: ana@example.com' }),
    ).toBe('validation_error 422: Invalid `to` field: <email>');
  });

  it('a plain send over more pages than one run carries every first name through continueSending', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 320; i++) {
        await ctx.db.insert('newsletterSubscribers', { email: `p${i}@example.com`, subscribedAt: 1, ...consented });
        await ctx.db.insert('users', { email: `p${i}@example.com`, name: nameOf(i) });
      }
    });
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: 'big',
      subject: 'Hola, {nombre}',
    });
    vi.useFakeTimers();
    await sendEdition(t, id);
    expect((await edition(t, id)).status).toBe('sending');
    // Two pages of 100 per action run.
    expect(inbox).toHaveLength(200);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await edition(t, id)).toMatchObject({ status: 'sent', recipientCount: 320 });
    expect(new Set(inbox.map((m) => m.to)).size).toBe(320);
    expect(inbox.find((m) => m.to === 'p319@example.com')?.subject).toBe(`Hola, ${nameOf(319)}`);
    const tokens = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', id))
        .collect(),
    );
    expect(tokens.every((row) => row.firstName?.startsWith('Persona'))).toBe(true);
  });
});

describe('diagnostic follow-up recovery', () => {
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
  const slotOf = (t: T, editionId: Id<'newsletterEditions'>, email = 'ana@example.com') =>
    t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', editionId).eq('email', email))
        .first(),
    );
  const confirm = (t: T, email = 'ana@example.com') =>
    t.run(async (ctx) => {
      const row = await ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', email))
        .first();
      await ctx.db.patch(row!._id, { status: 'active', confirmedAt: Date.now() });
    });

  async function setup(t: T) {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', TEST_BRIDGE_SECRET);
    const admin = await seedAdmin(t);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: 'E03',
      subject: 'Tu plan Pro',
    });
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + 5 * DAY,
    });
    return { admin, id };
  }

  it('claims no slot for an address that is not, and will not be, a subscriber', async () => {
    const t = makeConvexTest();
    const { id } = await setup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    expect(await slotOf(t, id)).toBeNull();
  });

  it('a pending subscriber who confirms within 24 h gets it once, from the job run after 24 h', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const { id } = await setup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    expect(await slotOf(t, id)).toMatchObject({ followUpAttempts: 0, followUpDueAt: expect.any(Number) });
    vi.advanceTimersByTime(1000);
    await t.finishInProgressScheduledFunctions();
    await confirm(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(received('ana@example.com', 'Tu plan Pro')).toBe(1);
    expect(await slotOf(t, id)).toMatchObject({ deliveredAt: expect.any(Number), followUpAttempts: 1 });
  });

  it('a pending subscriber who never confirms gets nothing, and the slot is released for a later diagnostic', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const { id } = await setup(t);
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(received('ana@example.com', 'Tu plan Pro')).toBe(0);
    expect(await slotOf(t, id)).toBeNull();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    expect(await slotOf(t, id)).not.toBeNull();
  });

  it('a thrown send is caught, recorded without PII and retried 15 minutes later with the same key', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const { id } = await setup(t);
    await addSubscriber(t, 'ana@example.com', { source: 'diagnostic', confirmedAt: 1 });
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    emailSend.mockImplementationOnce(async (message: Message, options?: { idempotencyKey?: string }) => {
      await resendFake(message, options);
      throw new Error('connection reset for ana@example.com');
    });
    vi.advanceTimersByTime(DAY);
    await t.finishInProgressScheduledFunctions();
    const failedSlot = await slotOf(t, id);
    expect(failedSlot).toMatchObject({ followUpAttempts: 1, followUpLastError: expect.any(String) });
    expect(failedSlot?.followUpLastError).not.toContain('ana@example.com');
    expect(JSON.stringify(error.mock.calls)).not.toContain('ana@example.com');
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(received('ana@example.com', 'Tu plan Pro')).toBe(1);
    expect(await slotOf(t, id)).toMatchObject({ deliveredAt: expect.any(Number), followUpAttempts: 2 });
    const keys = emailSend.mock.calls.map(([, options]) => options?.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  it('a never-attempted job for a replaced edition is re-planned onto the current one, and sent once', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const { admin, id } = await setup(t);
    await addSubscriber(t, 'ana@example.com');
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const next = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: 'E03 v2',
      subject: 'Nuevo',
    });
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, { enabled: true, editionId: next.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(received('ana@example.com', 'Tu plan Pro')).toBe(0);
    expect(received('ana@example.com', 'Nuevo')).toBe(1);
    expect(await slotOf(t, id)).toBeNull();
    expect(await slotOf(t, next.id)).toMatchObject({ deliveredAt: expect.any(Number) });
  });

  it('the sweep recovers a slot whose job was lost, and stops at three attempts', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const { id } = await setup(t);
    await addSubscriber(t, 'ana@example.com');
    await addSubscriber(t, 'tired@example.com');
    await t.run(async (ctx) => {
      for (const [email, attempts] of [
        ['ana@example.com', 0],
        ['tired@example.com', 3],
      ] as const) {
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email,
          token: crypto.randomUUID(),
          createdAt: 1,
          used: false,
          editionId: id,
          automation: 'diagnosticFollowUp',
          followUpDueAt: Date.now() - 60 * 60 * 1000,
          followUpAttempts: attempts,
        });
      }
    });
    expect(await t.mutation(internal.newsletterCampaign.sweepDiagnosticFollowUps, {})).toEqual({
      looked: 2,
      rescheduled: 1,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(received('ana@example.com', 'Tu plan Pro')).toBe(1);
    expect(received('tired@example.com')).toBe(0);
    expect((await slotOf(t, id, 'tired@example.com'))?.followUpDueAt).toBeUndefined();
  });
});

describe('smaller safeguards', () => {
  it('audienceChanged ignores key order and list order', () => {
    const a = { segments: ['A', 'C'] as const, excludeProBuyers: true, split: { key: 'k', arm: 'a' as const } };
    const b = { split: { arm: 'a' as const, key: 'k' }, excludeProBuyers: true, segments: ['C', 'A'] as const };
    expect(audienceChanged({ ...a, segments: [...a.segments] }, { ...b, segments: [...b.segments] })).toBe(false);
    expect(audienceChanged({ ...a, segments: [...a.segments] }, { ...b, segments: ['A'] })).toBe(true);
  });

  it('a buyer of any Pro-including plan is a Pro buyer', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    for (const [email, planCode] of [
      ['elite@example.com', 'elite_3m_500'],
      ['elite6@example.com', 'elite_6m_1500'],
      ['legacy@example.com', 'premium_3m_oneoff'],
    ] as const) {
      await addSubscriber(t, email);
      await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email });
        await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode,
          status: 'expired',
          createdAt: 1,
          updatedAt: 1,
        } as never);
      });
    }
    await addSubscriber(t, 'free@example.com');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: 'E04',
      subject: 'Asunto',
      audience: { segments: [], excludeProBuyers: true },
    });
    await sendEdition(t, id);
    expect(inbox.map((m) => m.to)).toEqual(['free@example.com']);
  });

  it('{nombre} comes from the lead that created and confirmed the subscription, never a later one', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const leadRow = (name: string) =>
      ({
        name,
        email: 'ana@example.com',
        marketingOptIn: true,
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
    await t.run((ctx) => ctx.db.insert('careerDiagnosticLeads', leadRow('Ana')));
    // The real double opt-in: the diagnostic asks, the link confirms.
    await t.mutation(internal.newsletter.subscribeFromDiagnostic, { email: 'ana@example.com', locale: 'es' });
    const token = await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').first());
    await t.mutation(api.newsletter.confirmSubscription, { token: token!.token });
    // A later submission typed another name for the same address.
    await t.run((ctx) => ctx.db.insert('careerDiagnosticLeads', leadRow('Impostora')));
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...BODY,
      title: 'x',
      subject: 'Hola, {nombre}',
    });
    await sendEdition(t, id);
    expect(inbox.filter((m) => m.to === 'ana@example.com').map((m) => m.subject)).toContain('Hola, Ana');
  });

  it('liftSuppression refuses a signed-in non-admin', async () => {
    const t = makeConvexTest();
    await addSubscriber(t, 'b@example.com', { deliverySuppressedAt: 1, deliverySuppressedReason: 'bounced' });
    const memberId = await t.run((ctx) => ctx.db.insert('users', { email: 'member@example.com' }));
    await expect(
      t
        .withIdentity({ subject: memberId as string })
        .mutation(api.newsletterCampaign.liftSuppression, { email: 'b@example.com' }),
    ).rejects.toThrow(/Not authorized/);
  });
});
