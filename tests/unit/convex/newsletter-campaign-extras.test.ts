// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

/**
 * PR B2 of the Black Friday 2026 campaign: the per-profile extra line, the
 * linked thumbnail and the campaign-inactive rule,
 * "Campaign sends").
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
type SentEmail = { to: string; subject: string; html: string; text: string };

const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const VIDEO = 'https://youtu.be/81_wRxNHZEs?utm_source=email&utm_medium=newsletter&utm_campaign=bf26&utm_content=v2_d';
const LINE = 'Este es el bloqueo que te salió en el diagnóstico. Empieza por aquí.';

const V2 = {
  title: 'V2 · Se cae al final',
  subject: '«Me llaman, hago la entrevista y luego nada»',
  body: `Hola, {nombre}:\n\n¿Te suena alguna de estas?\n\n→ Ver el vídeo (2 min): [youtu.be/81_wRxNHZEs](${VIDEO})\n\nLaura`,
  extraLine: { text: LINE, segments: ['D' as const], secondBrakes: ['english' as const] },
  image: {
    src: 'https://www.toptech.es/email/bf26/v2-d.png',
    href: VIDEO,
    alt: 'Vídeo de Laura: Se cae al final (2 min)',
  },
};

let inbox: SentEmail[] = [];
let counter = 0;
beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_SEND_INTERVAL_MS', '0');
  inbox = [];
  emailSend.mockReset();
  emailSend.mockImplementation(async (message: SentEmail) => {
    inbox.push(message);
    return { data: { id: `msg-${++counter}` }, error: null, headers: null };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const emailTo = (address: string) => {
  const email = inbox.find((e) => e.to === address);
  if (!email) throw new Error(`nothing was sent to ${address}`);
  return email;
};

async function seedAdmin(t: T): Promise<Client> {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string });
}

async function addSubscriber(t: T, email: string, fields: Partial<Doc<'newsletterSubscribers'>> = {}) {
  return t.run((ctx) => ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented, ...fields }));
}

/** A subscriber whose subscription is the confirmed opt-in of a diagnostic with this second brake. */
async function addDiagnosticSubscriber(
  t: T,
  email: string,
  segment: Doc<'careerDiagnosticLeads'>['segment'],
  secondBrake?: 'money' | 'english',
  confirmed = true,
) {
  return t.run(async (ctx) => {
    const leadId = await ctx.db.insert('careerDiagnosticLeads', {
      name: 'Persona',
      email,
      formVersion: 'long-v1',
      answers: [],
      segment,
      score: 1,
      maxScore: 2,
      classification: 'warm',
      nextStep: 'cvRoast',
      ...(secondBrake ? { secondBrake } : {}),
      origin: {},
      consentAt: 1,
      consentVersion: CONSENT_VERSION,
      locale: 'es',
      status: 'new',
      createdAt: 1,
    } as never);
    return ctx.db.insert('newsletterSubscribers', {
      email,
      subscribedAt: 1,
      ...consented,
      source: confirmed ? 'diagnostic' : 'footer',
      ...(confirmed ? { confirmedAt: 2 } : {}),
      diagnosticSegment: segment,
      diagnosticLeadId: leadId,
    });
  });
}

const sendEdition = (t: T, editionId: Id<'newsletterEditions'>) =>
  t.action(internal.newsletterEditions.sendEdition, { editionId });

describe('V2: per-profile extra line and linked thumbnail', () => {
  it('shows the line only to profile D or second brake english, and the thumbnail to everyone', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addDiagnosticSubscriber(t, 'd@example.com', 'D');
    await addDiagnosticSubscriber(t, 'english@example.com', 'A', 'english');
    await addDiagnosticSubscriber(t, 'money@example.com', 'A', 'money');
    // Second brake from a diagnostic that is not this subscription's confirmed opt-in: ignored.
    await addDiagnosticSubscriber(t, 'unconfirmed@example.com', 'A', 'english', false);
    await addSubscriber(t, 'none@example.com');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, V2);

    await sendEdition(t, id);

    const withLine = inbox.filter((e) => e.text.includes(LINE)).map((e) => e.to);
    expect(withLine.sort()).toEqual(['d@example.com', 'english@example.com']);
    expect(emailTo('d@example.com').text.startsWith(`Hola, Persona:\n\n${LINE}\n\n¿Te suena`)).toBe(true);
    expect(emailTo('none@example.com').html).not.toContain(LINE);
    for (const email of inbox) {
      expect(email.html.match(/<img /g)).toHaveLength(1);
      expect(email.html).toContain('src="https://www.toptech.es/email/bf26/v2-d.png"');
      expect(email.text).toContain(`Vídeo de Laura: Se cae al final (2 min) (${VIDEO})`);
    }
    const tokens = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', id))
        .collect(),
    );
    expect(Object.fromEntries(tokens.map((token) => [token.email, token.showExtraLine]))).toEqual({
      'd@example.com': true,
      'english@example.com': true,
      'money@example.com': false,
      'unconfirmed@example.com': false,
      'none@example.com': false,
    });
  });

  it('a retry keeps the line decided when the token was minted, with the same bytes and key', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const subscriberId = await addDiagnosticSubscriber(t, 'd@example.com', 'D');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, V2);
    emailSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'internal_server_error', statusCode: 500, message: 'try later' },
      headers: null,
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sendEdition(t, id);
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({ status: 'failed' });

    // A new diagnostic moves the subscriber out of D before the retry.
    await t.run((ctx) => ctx.db.patch(subscriberId, { diagnosticSegment: 'B' }));
    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await sendEdition(t, id);
    const [first, retry] = emailSend.mock.calls;
    expect(retry[0]).toEqual(first[0]);
    expect(retry[1].idempotencyKey).toBe(first[1].idempotencyKey);
    expect((retry[0] as SentEmail).text).toContain(LINE);
  });

  it('previews the line for a chosen segment or second brake, and for an address by its profile', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addDiagnosticSubscriber(t, 'english@example.com', 'A', 'english');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, V2);
    const preview = (args: Record<string, string>) =>
      admin.query(api.newsletterCampaign.previewEdition, { id, ...args });
    expect((await preview({})).showExtraLine).toBe(false);
    expect((await preview({ segment: 'D' })).text).toContain(LINE);
    expect((await preview({ segment: 'C' })).text).not.toContain(LINE);
    expect((await preview({ secondBrake: 'english' })).showExtraLine).toBe(true);
    expect((await preview({ email: 'english@example.com' })).showExtraLine).toBe(true);
  });

  it('a test send to one address follows that address’s profile', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addDiagnosticSubscriber(t, 'd@example.com', 'D');
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, V2);
    vi.useFakeTimers();
    await admin.mutation(api.newsletterCampaign.sendTestTo, { id, email: 'd@example.com' });
    await admin.mutation(api.newsletterCampaign.sendTestTo, { id, email: 'other@example.com' });
    vi.runAllTimers();
    await t.finishInProgressScheduledFunctions();
    vi.useRealTimers();
    expect(emailTo('d@example.com').text).toContain(LINE);
    expect(emailTo('other@example.com').text).not.toContain(LINE);
  });

  it('updates and clears the new fields, and refuses an invalid image server-side', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await expect(
      admin.mutation(api.newsletterCampaign.createPlain, {
        ...V2,
        image: { ...V2.image, src: 'https://evil.example/x.png' },
      }),
    ).rejects.toThrow(/imagen/);
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, V2);
    await admin.mutation(api.newsletterCampaign.updatePlain, {
      id,
      extraLine: { text: 'Para M o dinero.', segments: ['M'], secondBrakes: ['money'] },
    });
    let stored = await t.run((ctx) => ctx.db.get(id));
    expect(stored?.plain?.extraLine?.segments).toEqual(['M']);
    expect(stored?.plain?.image?.alt).toBe(V2.image.alt);
    await admin.mutation(api.newsletterCampaign.updatePlain, { id, extraLine: null, image: null });
    stored = await t.run((ctx) => ctx.db.get(id));
    expect(stored?.plain?.extraLine).toBeUndefined();
    expect(stored?.plain?.image).toBeUndefined();
  });
});

describe('campaign-inactive rule', () => {
  /** Three sent editions; `opened` / `clicked` record the webhook's first events per address. */
  async function seedEngagement(t: T) {
    const now = Date.now();
    const campaignStart = now - 10 * 24 * 60 * 60 * 1000;
    return t.run(async (ctx) => {
      const editions: Id<'newsletterEditions'>[] = [];
      for (const title of ['E01 a', 'E02', 'V1']) {
        editions.push(
          await ctx.db.insert('newsletterEditions', {
            editionNumber: 0,
            title,
            previewText: '',
            kind: 'plain',
            plain: { subject: title, body: 'Hola' },
            contentFormat: 'raw',
            status: 'sent',
            firstClaimedAt: campaignStart,
            sentAt: campaignStart,
            createdAt: campaignStart,
            updatedAt: now,
          }),
        );
      }
      const subscribers: Record<string, Id<'newsletterSubscribers'>> = {};
      const add = async (email: string, fields: Partial<Doc<'newsletterSubscribers'>> = {}) => {
        subscribers[email] = await ctx.db.insert('newsletterSubscribers', {
          email,
          subscribedAt: 1,
          ...consented,
          ...fields,
        });
      };
      const deliver = (
        editionId: Id<'newsletterEditions'>,
        email: string,
        extra: Partial<Doc<'newsletterUnsubscribeTokens'>> = {},
      ) =>
        ctx.db.insert('newsletterUnsubscribeTokens', {
          email,
          token: crypto.randomUUID(),
          createdAt: now,
          used: false,
          editionId,
          deliveredAt: now,
          ...extra,
        });
      await add('opener@example.com');
      await deliver(editions[0], 'opener@example.com', { openedAt: now });
      await deliver(editions[2], 'opener@example.com', { openedAt: now });
      await add('clicker@example.com');
      // The webhook sets openedAt on a click too.
      await deliver(editions[1], 'clicker@example.com', { clickedAt: now, openedAt: now });
      await deliver(editions[1], 'opener@example.com', { openedAt: now });
      await add('silent@example.com');
      await deliver(editions[0], 'silent@example.com');
      await deliver(editions[1], 'silent@example.com');
      await add('Mixed@Example.com');
      await deliver(editions[2], 'mixed@example.com');
      // Joined after the editions: never reached, never marked.
      await add('late@example.com');
      // Resend accepted it but its own list suppressed it: not a delivery.
      await add('resend-suppressed@example.com');
      await deliver(editions[0], 'resend-suppressed@example.com', { suppressedAt: now });
      // No valid consent: outside the rule.
      await add('admin-added@example.com', { source: 'admin' });
      await deliver(editions[0], 'admin-added@example.com');
      return { editions, subscribers, now, campaignStart };
    });
  }

  const rows = (t: T) => t.run((ctx) => ctx.db.query('newsletterSubscribers').collect());

  it('a dry run returns only counts and writes nothing', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    const before = await rows(t);
    const result = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: true,
    });
    expect(result).toMatchObject({
      active: 7,
      consented: 6,
      notReached: 2,
      engaged: 2,
      inactive: 2,
      alreadyMarked: 0,
      marked: 0,
      dryRun: true,
    });
    expect(result.wouldRefuse).toBeNull();
    // Per edition: deliveries (accepted, not bounced, failed or suppressed), opens and clicks.
    expect(result.editions).toEqual([
      { id: editions[0], delivered: 3, opened: 1, clicked: 0, opensMaybeOff: false },
      { id: editions[1], delivered: 3, opened: 2, clicked: 1, opensMaybeOff: false },
      { id: editions[2], delivered: 2, opened: 1, clicked: 0, opensMaybeOff: false },
    ]);
    expect(await rows(t)).toEqual(before);
  });

  it('marks who received and never opened or clicked, nothing else, and is idempotent', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    const before = await rows(t);
    const first = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: false,
    });
    expect(first).toMatchObject({ inactive: 2, marked: 2, alreadyMarked: 0 });
    const after = await rows(t);
    const marked = after.filter((row) => row.campaignInactiveAt !== undefined).map((row) => row.email);
    expect(marked.sort()).toEqual(['Mixed@Example.com', 'silent@example.com']);
    // Only the new field changed: status, consent and suppression are as they were.
    expect(after.map(({ campaignInactiveAt: _marked, ...row }) => row)).toEqual(before);

    const markedAt = after.find((row) => row.email === 'silent@example.com')?.campaignInactiveAt;
    const second = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: false,
    });
    expect(second).toMatchObject({ inactive: 2, marked: 0, alreadyMarked: 2 });
    expect((await rows(t)).find((row) => row.email === 'silent@example.com')?.campaignInactiveAt).toBe(markedAt);
  });

  it('refuses editions with no open or click at all, unfinished editions, and repeated ones', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    // No open or click recorded on any edition: tracking or the webhook was off.
    await t.run(async (ctx) => {
      const tokens = await ctx.db.query('newsletterUnsubscribeTokens').collect();
      for (const token of tokens) await ctx.db.patch(token._id, { openedAt: undefined, clickedAt: undefined });
    });
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: false }),
    ).rejects.toThrow(expect.objectContaining({ data: expect.objectContaining({ code: 'TRACKING_OFF' }) }));
    expect((await rows(t)).some((row) => row.campaignInactiveAt !== undefined)).toBe(false);
    await t.run((ctx) => ctx.db.patch(editions[2], { status: 'sending' }));
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: true }),
    ).rejects.toThrow(/sent|automatización/);
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, {
        editionIds: [editions[0], editions[0]],
        dryRun: true,
      }),
    ).rejects.toThrow(/repetidas/);
  });

  it('rejects anonymous and non-admin callers and writes nothing', async () => {
    const t = makeConvexTest();
    const { editions } = await seedEngagement(t);
    const memberId = await t.run((ctx) => ctx.db.insert('users', { email: 'member@example.com' }));
    const member = t.withIdentity({ subject: memberId as string });
    const before = await rows(t);
    const args = { editionIds: editions, dryRun: false };
    await expect(t.action(api.newsletterCampaign.markCampaignInactive, args)).rejects.toThrow(/Not authenticated/);
    await expect(member.action(api.newsletterCampaign.markCampaignInactive, args)).rejects.toThrow(/Not authorized/);
    expect(await rows(t)).toEqual(before);
  });

  it('refuses a run when one edition with deliveries has no open and no click, even if others do', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    // A fourth edition whose tracking was off: deliveries, no events. Its only reader looks inactive.
    const untracked = await t.run(async (ctx) => {
      const id = await ctx.db.insert('newsletterEditions', {
        editionNumber: 0,
        title: 'E02 sin tracking',
        previewText: '',
        kind: 'plain',
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw',
        status: 'sent',
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert('newsletterSubscribers', {
        email: 'only-untracked@example.com',
        subscribedAt: 1,
        ...consented,
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'only-untracked@example.com',
        token: 'tok-blind',
        createdAt: 1,
        used: false,
        editionId: id,
        deliveredAt: 1,
      });
      return id;
    });
    const all = [...editions, untracked];
    const dry = await admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: all, dryRun: true });
    // The dry run says, before any count, what a real run would refuse.
    expect(dry.wouldRefuse).toEqual([{ code: 'TRACKING_OFF', editionIds: [untracked] }]);
    expect(dry.editions.at(-1)).toEqual({
      id: untracked,
      delivered: 1,
      opened: 0,
      clicked: 0,
      opensMaybeOff: true,
    });
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: all, dryRun: false }),
    ).rejects.toThrow(
      expect.objectContaining({ data: expect.objectContaining({ code: 'TRACKING_OFF', editionIds: [untracked] }) }),
    );
    // Confirming open tracking does not override an edition with no event at all.
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, {
        editionIds: all,
        dryRun: false,
        openTrackingCheckedEditionIds: all,
      }),
    ).rejects.toThrow(expect.objectContaining({ data: expect.objectContaining({ code: 'TRACKING_OFF' }) }));
    expect((await rows(t)).some((row) => row.campaignInactiveAt !== undefined)).toBe(false);
  });

  it('reports every refusal at once: an untracked edition and an unchecked opensMaybeOff one', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    const untracked = await t.run(async (ctx) => {
      const id = await ctx.db.insert('newsletterEditions', {
        editionNumber: 0,
        title: 'sin tracking',
        previewText: '',
        kind: 'plain',
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw',
        status: 'sent',
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'silent@example.com',
        token: 'tok-silent',
        createdAt: 1,
        used: false,
        editionId: id,
        deliveredAt: 1,
      });
      // E02: clicks only.
      for (const token of await ctx.db.query('newsletterUnsubscribeTokens').collect()) {
        if (token.editionId === editions[1] && token.clickedAt === undefined) {
          await ctx.db.patch(token._id, { openedAt: undefined });
        }
      }
      return id;
    });
    const all = [...editions, untracked];
    const expected = [
      { code: 'TRACKING_OFF', editionIds: [untracked] },
      { code: 'OPEN_TRACKING_UNCHECKED', editionIds: [editions[1]] },
    ];
    const dry = await admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: all, dryRun: true });
    expect(dry.wouldRefuse).toEqual(expected);
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: all, dryRun: false }),
    ).rejects.toThrow(expect.objectContaining({ data: expect.objectContaining({ refusals: expected }) }));
  });

  it('an abandoned arm with no deliveries and the E03 automation edition may be listed', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    const [abandoned, automation] = await t.run(async (ctx) => {
      const base = {
        editionNumber: 0,
        previewText: '',
        kind: 'plain' as const,
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw' as const,
        createdAt: 1,
        updatedAt: 1,
      };
      const arm = await ctx.db.insert('newsletterEditions', {
        ...base,
        title: 'E01 b',
        status: 'draft',
        abandonedAt: 1,
        audience: { segments: [], split: { key: 'e01', arm: 'b' } },
      });
      // E03 is sent one by one and never becomes `sent`; Mixed opened it.
      const e03 = await ctx.db.insert('newsletterEditions', {
        ...base,
        title: 'E03',
        status: 'draft',
        automation: 'diagnosticFollowUp',
        firstClaimedAt: 1,
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'mixed@example.com',
        token: 'tok-e03',
        createdAt: 1,
        used: false,
        editionId: e03,
        automation: 'diagnosticFollowUp',
        deliveredAt: 1,
        openedAt: 2,
      });
      return [arm, e03];
    });
    const result = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: [...editions, abandoned, automation],
      dryRun: false,
    });
    expect(result.editions.find((e) => e.id === abandoned)).toEqual({
      id: abandoned,
      delivered: 0,
      opened: 0,
      clicked: 0,
      opensMaybeOff: false,
    });
    // Mixed opened E03: engaged, so only Silent is marked.
    expect(result).toMatchObject({ engaged: 3, inactive: 1, marked: 1 });
    expect((await rows(t)).filter((row) => row.campaignInactiveAt !== undefined).map((row) => row.email)).toEqual([
      'silent@example.com',
    ]);
  });

  it('a diagnostic since the campaign started or a Pro purchase counts as engagement', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions, now, campaignStart } = await seedEngagement(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('careerDiagnosticLeads', {
        name: 'S',
        email: 'silent@example.com',
        formVersion: 'short-v1',
        answers: [],
        segment: 'A',
        score: 1,
        maxScore: 2,
        classification: 'warm',
        nextStep: 'cvRoast',
        origin: {},
        consentAt: now,
        consentVersion: CONSENT_VERSION,
        locale: 'es',
        status: 'new',
        createdAt: now,
      } as never);
      const userId = await ctx.db.insert('users', { email: 'mixed@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      } as never);
    });
    // A diagnostic from before the campaign is not engagement with it.
    await addSubscriber(t, 'old-diagnostic@example.com');
    await t.run(async (ctx) => {
      await ctx.db.insert('careerDiagnosticLeads', {
        name: 'O',
        email: 'old-diagnostic@example.com',
        formVersion: 'short-v1',
        answers: [],
        segment: 'A',
        score: 1,
        maxScore: 2,
        classification: 'warm',
        nextStep: 'cvRoast',
        origin: {},
        consentAt: campaignStart - 1,
        consentVersion: CONSENT_VERSION,
        locale: 'es',
        status: 'new',
        createdAt: campaignStart - 1,
      } as never);
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'old-diagnostic@example.com',
        token: 'tok-old',
        createdAt: now,
        used: false,
        editionId: editions[0],
        deliveredAt: now,
      });
    });
    const result = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: false,
    });
    expect(result).toMatchObject({ engaged: 4, inactive: 1, marked: 1 });
    expect((await rows(t)).filter((row) => row.campaignInactiveAt !== undefined).map((row) => row.email)).toEqual([
      'old-diagnostic@example.com',
    ]);
  });

  it('bounced, failed or (when the edition reports them) unconfirmed deliveries are not deliveries', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    await t.run(async (ctx) => {
      const tokens = await ctx.db.query('newsletterUnsubscribeTokens').collect();
      for (const token of tokens) {
        // V1 reports `email.delivered`: everyone but Mixed got confirmations.
        if (token.editionId === editions[2] && token.email !== 'mixed@example.com') {
          await ctx.db.patch(token._id, { deliveryConfirmedAt: 1 });
        }
        // Silent's E01 bounced and E02 failed.
        if (token.email === 'silent@example.com') {
          await ctx.db.patch(token._id, token.editionId === editions[0] ? { bouncedAt: 1 } : { failedAt: 1 });
        }
      }
    });
    const result = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: true,
    });
    expect(result).toMatchObject({ inactive: 0, notReached: 4 });
    expect(result.editions[2]).toEqual({ id: editions[2], delivered: 1, opened: 1, clicked: 0, opensMaybeOff: false });
  });

  it('confirmation mode follows any email.delivered on the edition, even on a delivery that later bounced', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const now = Date.now();
    const edition = await t.run(async (ctx) => {
      const id = await ctx.db.insert('newsletterEditions', {
        editionNumber: 0,
        title: 'V1',
        previewText: '',
        kind: 'plain',
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw',
        status: 'sent',
        sentAt: now,
        createdAt: now,
        updatedAt: now,
      });
      const tokens: Array<[string, Partial<Doc<'newsletterUnsubscribeTokens'>>]> = [
        // Confirmed by the receiving server, then bounced: the edition does report deliveries.
        ['confirmed-bounced@example.com', { deliveryConfirmedAt: now, bouncedAt: now }],
        // Opened without a confirmation event.
        ['opened@example.com', { openedAt: now }],
        // Accepted only: no confirmation for it, so in confirmation mode it is not a delivery.
        ['accepted-only@example.com', {}],
      ];
      for (const [email, extra] of tokens) {
        await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented });
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email,
          token: `t-${email}`,
          createdAt: now,
          used: false,
          editionId: id,
          deliveredAt: now,
          ...extra,
        });
      }
      return id;
    });
    const result = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: [edition],
      dryRun: false,
    });
    expect(result.editions[0]).toMatchObject({ delivered: 0, opened: 1 });
    expect(result).toMatchObject({ engaged: 1, notReached: 2, inactive: 0, marked: 0 });
    expect((await rows(t)).some((row) => row.campaignInactiveAt !== undefined)).toBe(false);
  });

  it('refuses an edition whose opens may be off unless the admin confirms open tracking was on', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    // Clicks only on E02 (as with open tracking off and click tracking on): opened == clicked.
    await t.run(async (ctx) => {
      for (const token of await ctx.db.query('newsletterUnsubscribeTokens').collect()) {
        if (token.editionId === editions[1] && token.clickedAt === undefined) {
          await ctx.db.patch(token._id, { openedAt: undefined });
        }
      }
    });
    // V1 too: Mixed's click only.
    await t.run(async (ctx) => {
      for (const token of await ctx.db.query('newsletterUnsubscribeTokens').collect()) {
        if (token.editionId === editions[2]) {
          await ctx.db.patch(
            token._id,
            token.email === 'mixed@example.com' ? { clickedAt: 1, openedAt: 1 } : { openedAt: undefined },
          );
        }
      }
    });
    const dry = await admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: true });
    expect(dry.editions[1]).toMatchObject({ opened: 1, clicked: 1, opensMaybeOff: true });
    expect(dry.wouldRefuse).toEqual([{ code: 'OPEN_TRACKING_UNCHECKED', editionIds: [editions[1], editions[2]] }]);
    // Waiving one edition leaves the other refused: each is checked on its own.
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, {
        editionIds: editions,
        dryRun: false,
        openTrackingCheckedEditionIds: [editions[1]],
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        data: expect.objectContaining({ code: 'OPEN_TRACKING_UNCHECKED', editionIds: [editions[2]] }),
      }),
    );
    await expect(
      admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: false }),
    ).rejects.toThrow(
      expect.objectContaining({
        data: expect.objectContaining({ code: 'OPEN_TRACKING_UNCHECKED', editionIds: [editions[1], editions[2]] }),
      }),
    );
    expect((await rows(t)).some((row) => row.campaignInactiveAt !== undefined)).toBe(false);
    const run = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: false,
      openTrackingCheckedEditionIds: [editions[1], editions[2]],
    });
    expect(run.marked).toBeGreaterThan(0);
  });

  it('logs the run markedAt before marking (no address), so it survives redacted errors', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const run = await admin.action(api.newsletterCampaign.markCampaignInactive, {
      editionIds: editions,
      dryRun: false,
    });
    const logged = info.mock.calls.map((call) => call.join(' ')).find((line) => line.includes(String(run.markedAt)));
    expect(logged).toBeDefined();
    expect(logged).not.toMatch(/@/);
  });

  it('the scheduled clear does nothing for a delivery that shows no open or click', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    await admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: false });
    const token = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterUnsubscribeTokens').collect()).find(
        (row) => row.email === 'silent@example.com' && row.editionId !== undefined,
      ),
    );
    expect(token?.openedAt).toBeUndefined();
    expect(await t.mutation(internal.newsletterCampaign.clearInactiveForDelivery, { tokenId: token!._id })).toEqual({
      cleared: false,
    });
    const row = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterSubscribers').collect()).find((r) => r.email === 'silent@example.com'),
    );
    expect(row?.campaignInactiveAt).toBeDefined();
    // A test-send token (no edition) with an open does not clear it either.
    const testToken = await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'silent@example.com',
        token: 'tok-test',
        createdAt: 1,
        used: false,
        openedAt: 2,
      }),
    );
    expect(await t.mutation(internal.newsletterCampaign.clearInactiveForDelivery, { tokenId: testToken })).toEqual({
      cleared: false,
    });
  });

  it('a later open or click, live or parked, schedules the clear of the inactive mark', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { editions } = await seedEngagement(t);
    await admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: false });
    const marked = () =>
      t.run(async (ctx) =>
        (await ctx.db.query('newsletterSubscribers').collect())
          .filter((row) => row.campaignInactiveAt !== undefined)
          .map((row) => row.email)
          .sort(),
      );
    /** Runs `fn` with fake timers, then whatever it scheduled. */
    const withScheduled = async (fn: () => Promise<unknown>) => {
      vi.useFakeTimers();
      try {
        await fn();
        vi.runAllTimers();
        await t.finishInProgressScheduledFunctions();
      } finally {
        vi.useRealTimers();
      }
    };
    expect(await marked()).toEqual(['Mixed@Example.com', 'silent@example.com']);
    const tokenOf = (email: string, editionId: Id<'newsletterEditions'>) =>
      t.run(async (ctx) =>
        (await ctx.db.query('newsletterUnsubscribeTokens').collect()).find(
          (token) => token.email === email && token.editionId === editionId,
        ),
      );
    const setMessageId = (id: Id<'newsletterUnsubscribeTokens'>, messageId: string) =>
      t.run((ctx) => ctx.db.patch(id, { resendMessageId: messageId }));

    // An unsubscribe click is not engagement: the mark stays.
    const silentE01 = await tokenOf('silent@example.com', editions[0]);
    await setMessageId(silentE01!._id, 'msg-silent-e01');
    await withScheduled(() =>
      t.mutation(internal.resendWebhook.recordEvent, {
        svixId: 'evt-unsub',
        type: 'email.clicked',
        messageId: 'msg-silent-e01',
        unsubscribeClick: true,
      }),
    );
    expect(await marked()).toEqual(['Mixed@Example.com', 'silent@example.com']);

    // Live: the event writes the open at once and schedules the clear.
    const silentE02 = await tokenOf('silent@example.com', editions[1]);
    await setMessageId(silentE02!._id, 'msg-silent-e02');
    await withScheduled(async () => {
      await t.mutation(internal.resendWebhook.recordEvent, {
        svixId: 'evt-open',
        type: 'email.opened',
        messageId: 'msg-silent-e02',
      });
      // Written by the event itself; the clear is a separate, scheduled mutation.
      expect((await tokenOf('silent@example.com', editions[1]))?.openedAt).toEqual(expect.any(Number));
      expect(await marked()).toEqual(['Mixed@Example.com', 'silent@example.com']);
    });
    expect(await marked()).toEqual(['Mixed@Example.com']);

    // Parked: the click arrives before the delivery is recorded, then recordDeliveries applies it.
    // Mixed's token has no subscriberId and its row keeps its legacy casing.
    // Its delivery is not recorded yet when the click arrives (a page whose record is still pending).
    const mixedV1 = await tokenOf('mixed@example.com', editions[2]);
    await t.run((ctx) => ctx.db.patch(mixedV1!._id, { deliveredAt: undefined }));
    await withScheduled(async () => {
      await t.mutation(internal.resendWebhook.recordEvent, {
        svixId: 'evt-parked',
        type: 'email.clicked',
        messageId: 'msg-mixed-v1',
        editionTag: editions[2],
      });
      await t.mutation(internal.newsletterEditions.recordDeliveries, {
        editionId: editions[2],
        emails: ['mixed@example.com'],
        messageIds: [{ email: 'mixed@example.com', id: 'msg-mixed-v1' }],
      });
      expect((await tokenOf('mixed@example.com', editions[2]))?.clickedAt).toEqual(expect.any(Number));
    });
    expect(await marked()).toEqual([]);
  });

  it('finds the subscriber by email when the delivery has no subscriberId or it points to a deleted row', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const [exactToken, staleToken] = await t.run(async (ctx) => {
      const editionId = await ctx.db.insert('newsletterEditions', {
        editionNumber: 0,
        title: 'V1',
        previewText: '',
        kind: 'plain',
        plain: { subject: 's', body: 'Hola' },
        contentFormat: 'raw',
        status: 'sent',
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('newsletterSubscribers', {
        email: 'exact@example.com',
        subscribedAt: 1,
        ...consented,
        campaignInactiveAt: 1,
      });
      // The token points to a row deleted since; the address's current row has legacy casing.
      const gone = await ctx.db.insert('newsletterSubscribers', {
        email: 'stale@example.com',
        subscribedAt: 1,
        ...consented,
      });
      await ctx.db.delete(gone);
      await ctx.db.insert('newsletterSubscribers', {
        email: 'Stale@Example.com',
        subscribedAt: 1,
        ...consented,
        campaignInactiveAt: 1,
      });
      const base = { createdAt: now, used: false, editionId, deliveredAt: now };
      return [
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          ...base,
          email: 'exact@example.com',
          token: 't-exact',
          resendMessageId: 'm-exact',
        }),
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          ...base,
          email: 'stale@example.com',
          token: 't-stale',
          resendMessageId: 'm-stale',
          subscriberId: gone,
        }),
      ];
    });
    expect(exactToken && staleToken).toBeTruthy();
    vi.useFakeTimers();
    try {
      await t.mutation(internal.resendWebhook.recordEvent, {
        svixId: 'e1',
        type: 'email.opened',
        messageId: 'm-exact',
      });
      await t.mutation(internal.resendWebhook.recordEvent, {
        svixId: 'e2',
        type: 'email.opened',
        messageId: 'm-stale',
      });
      vi.runAllTimers();
      await t.finishInProgressScheduledFunctions();
    } finally {
      vi.useRealTimers();
    }
    const left = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterSubscribers').collect()).filter((row) => row.campaignInactiveAt !== undefined),
    );
    expect(left).toEqual([]);
  });

  describe('undo', () => {
    it('unmarks by email (someone who replied), normalized, mixed-case legacy rows included', async () => {
      const t = makeConvexTest();
      const admin = await seedAdmin(t);
      const { editions } = await seedEngagement(t);
      await admin.action(api.newsletterCampaign.markCampaignInactive, { editionIds: editions, dryRun: false });
      const args = { emails: ['  MIXED@example.com ', 'silent@EXAMPLE.com', 'unknown@example.com'] };
      expect(await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, args)).toEqual({
        dryRun: true,
        matched: 2,
        cleared: 0,
        more: false,
        notFound: 1,
        incomplete: false,
      });
      expect(
        await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { ...args, dryRun: false }),
      ).toMatchObject({ matched: 2, cleared: 2 });
      expect((await rows(t)).some((row) => row.campaignInactiveAt !== undefined)).toBe(false);
      await expect(
        admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
          emails: Array.from({ length: 501 }, (_, i) => `x${i}@example.com`),
        }),
      ).rejects.toThrow(/500/);
    });

    it('reaches a marked row behind more unmarked rows of the same address than one call reads', async () => {
      const t = makeConvexTest();
      const admin = await seedAdmin(t);
      await t.run(async (ctx) => {
        for (let i = 0; i < 1001; i++) {
          await ctx.db.insert('newsletterSubscribers', { email: 'crowd@example.com', subscribedAt: 1, ...consented });
        }
        await ctx.db.insert('newsletterSubscribers', {
          email: 'crowd@example.com',
          subscribedAt: 1,
          ...consented,
          campaignInactiveAt: 9,
        });
      });
      const result = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
        emails: ['crowd@example.com'],
        dryRun: false,
      });
      expect(result).toMatchObject({ matched: 1, cleared: 1, more: false, notFound: 0 });
    });

    it('clears at most 500 rows per call and says when there are more', async () => {
      const t = makeConvexTest();
      const admin = await seedAdmin(t);
      await t.run(async (ctx) => {
        for (let i = 0; i < 501; i++) {
          await ctx.db.insert('newsletterSubscribers', {
            email: 'many@example.com',
            subscribedAt: 1,
            ...consented,
            campaignInactiveAt: 9,
          });
        }
      });
      const first = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
        emails: ['many@example.com'],
        dryRun: false,
      });
      expect(first).toMatchObject({ matched: 500, cleared: 500, more: true });
      const second = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
        emails: ['many@example.com'],
        dryRun: false,
      });
      expect(second).toMatchObject({ cleared: 1, more: false });
    });

    it('unmarks every indexed row of an address, scans for legacy casing only when the index finds none', async () => {
      const t = makeConvexTest();
      const admin = await seedAdmin(t);
      await addSubscriber(t, 'dup@example.com', { campaignInactiveAt: 7 });
      await addSubscriber(t, 'dup@example.com', { campaignInactiveAt: 7, status: 'unsubscribed' });
      // A legacy-casing duplicate of an address the index finds: not scanned for (undo it by id).
      await addSubscriber(t, 'Dup@Example.com', { campaignInactiveAt: 7 });
      // An address with only a legacy-casing row: the scan finds it.
      await addSubscriber(t, 'Legacy@Example.com', { campaignInactiveAt: 7 });
      const result = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
        emails: ['DUP@example.com', 'legacy@example.com', 'nobody@example.com'],
        dryRun: false,
      });
      expect(result).toEqual({ dryRun: false, matched: 3, cleared: 3, more: false, notFound: 1, incomplete: false });
      const left = (await t.run((ctx) => ctx.db.query('newsletterSubscribers').collect()))
        .filter((row) => row.campaignInactiveAt !== undefined)
        .map((row) => row.email);
      expect(left).toEqual(['Dup@Example.com']);
    });

    it('unmarks a run by its timestamp or by subscriber ids, dry run by default, admin only', async () => {
      const t = makeConvexTest();
      const admin = await seedAdmin(t);
      const { editions, subscribers } = await seedEngagement(t);
      const run = await admin.action(api.newsletterCampaign.markCampaignInactive, {
        editionIds: editions,
        dryRun: false,
      });
      expect(run.markedAt).toEqual(expect.any(Number));
      // An older mark from another run is left alone by a timestamp undo.
      await t.run((ctx) => ctx.db.patch(subscribers['late@example.com'], { campaignInactiveAt: 5 }));

      const dry = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { markedAt: run.markedAt! });
      expect(dry).toEqual({ dryRun: true, matched: 2, cleared: 0, more: false });
      expect((await rows(t)).filter((row) => row.campaignInactiveAt !== undefined)).toHaveLength(3);

      const done = await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
        markedAt: run.markedAt!,
        dryRun: false,
      });
      expect(done).toEqual({ dryRun: false, matched: 2, cleared: 2, more: false });
      expect((await rows(t)).filter((row) => row.campaignInactiveAt !== undefined).map((row) => row.email)).toEqual([
        'late@example.com',
      ]);

      expect(
        await admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {
          subscriberIds: [subscribers['late@example.com'], subscribers['opener@example.com']],
          dryRun: false,
        }),
      ).toEqual({ dryRun: false, matched: 1, cleared: 1, more: false });
      expect((await rows(t)).some((row) => row.campaignInactiveAt !== undefined)).toBe(false);

      await expect(admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, {})).rejects.toThrow(/markedAt/);
      await expect(
        admin.mutation(api.newsletterCampaign.unmarkCampaignInactive, { markedAt: 5, emails: ['a@example.com'] }),
      ).rejects.toThrow(/markedAt/);
      const memberId = await t.run((ctx) => ctx.db.insert('users', { email: 'member@example.com' }));
      const member = t.withIdentity({ subject: memberId as string });
      await expect(t.mutation(api.newsletterCampaign.unmarkCampaignInactive, { markedAt: 5 })).rejects.toThrow(
        /Not authenticated/,
      );
      await expect(member.mutation(api.newsletterCampaign.unmarkCampaignInactive, { markedAt: 5 })).rejects.toThrow(
        /Not authorized/,
      );
    });
  });

  it('excludeCampaignInactive leaves marked subscribers out of later sends and counts; others still get them', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'active@example.com');
    await addSubscriber(t, 'inactive@example.com', { campaignInactiveAt: 1 });
    const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
      ...V2,
      audience: { segments: [], excludeCampaignInactive: true },
    });
    const funnel = await admin.action(api.newsletterCampaign.previewCampaignAudience, { editionId: id });
    expect(funnel).toMatchObject({ recipients: 1, excludedBy: { campaignInactive: 1 } });
    await sendEdition(t, id);
    expect(inbox.map((e) => e.to)).toEqual(['active@example.com']);

    // Without the filter the mark changes nothing: it is not an unsubscribe.
    const { id: other } = await admin.mutation(api.newsletterCampaign.createPlain, { ...V2, title: 'V2 bis' });
    await sendEdition(t, other);
    expect(inbox.map((e) => e.to).sort()).toEqual(['active@example.com', 'active@example.com', 'inactive@example.com']);
  });

  it('a Career Drop template edition refuses the filter', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await expect(
      admin.mutation(api.newsletterEditions.create, {
        title: 'Career Drop',
        previewText: 'p',
        tipOfTheWeek: { title: 't', content: 'c' },
        featuredResource: { title: 'r', description: 'd', url: '/recursos', type: 'guide' },
        motivationalQuote: { quote: 'q', author: 'a' },
        audience: { segments: [], excludeCampaignInactive: true },
      }),
    ).rejects.toThrow(/plain editions/);
  });
});
