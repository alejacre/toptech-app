// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest, newsletterRecipients } from '../_convex-test-setup';

const { batchSend } = vi.hoisted(() => ({ batchSend: vi.fn() }));
vi.mock('resend', () => ({
  Resend: class {
    batch = { send: batchSend };
  },
}));

type T = ReturnType<typeof makeConvexTest>;
type Subscriber = Omit<Doc<'newsletterSubscribers'>, '_id' | '_creationTime' | 'subscribedAt'>;

const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;

/** One row per consent case; only the first four may receive marketing. */
const SUBSCRIBERS: Subscriber[] = [
  { email: 'c1@example.com', ...consented, diagnosticSegment: 'C' },
  { email: 'c2@example.com', ...consented, source: 'diagnostic', diagnosticSegment: 'C' },
  { email: 'a1@example.com', ...consented, source: 'signup', diagnosticSegment: 'A' },
  { email: 'legacy-ok@example.com', status: 'active', legacyConsent: 'valid' },
  { email: 'none@example.com', status: 'active' },
  { email: 'legacy-doubt@example.com', status: 'active', legacyConsent: 'doubtful', diagnosticSegment: 'C' },
  { email: 'admin-added@example.com', status: 'active', source: 'admin', diagnosticSegment: 'C' },
  { email: 'pending@example.com', ...consented, status: 'pending', diagnosticSegment: 'C' },
  { email: 'gone@example.com', ...consented, status: 'unsubscribed', diagnosticSegment: 'C' },
];

const EDITION = {
  title: 'Haz el diagnóstico completo',
  previewText: 'Cuatro minutos para saber qué te frena',
  tipOfTheWeek: { title: 'Tip', content: 'Contenido' },
  featuredResource: {
    title: 'Diagnóstico',
    description: 'Desc',
    url: 'https://www.toptech.es/diagnostico',
    type: 'tool',
  },
  motivationalQuote: { quote: 'Cita', author: 'Laura' },
} as const;

async function seed(t: T) {
  await t.run(async (ctx) => {
    for (const row of SUBSCRIBERS) await ctx.db.insert('newsletterSubscribers', { subscribedAt: 1, ...row });
  });
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string });
}

type SentEmail = { to: string; subject: string; html: string; headers: Record<string, string> };

function sentEmails(): SentEmail[] {
  return batchSend.mock.calls.flatMap(([emails]) => emails as SentEmail[]);
}

function sentTo(): string[] {
  return sentEmails()
    .map((e) => e.to)
    .sort();
}

function emailTo(address: string): SentEmail {
  const email = sentEmails().find((e) => e.to === address);
  if (!email) throw new Error(`nothing was sent to ${address}`);
  return email;
}

/** Resend's batch response: `data.data` holds one id per email sent; permissive mode adds `data.errors`. */
async function accepted(emails: unknown[]) {
  return { data: { data: emails.map((_, i) => ({ id: `e${i}` })) }, error: null };
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  batchSend.mockReset();
  batchSend.mockImplementation(accepted);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('newsletter audience', () => {
  it('counts only subscribers with valid marketing consent, by segment, for admins only', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    await expect(t.query(api.newsletterEditions.previewAudience, {})).rejects.toThrow();

    expect(await admin.query(api.newsletterEditions.previewAudience, {})).toEqual({
      recipients: 4,
      bySegment: { A: 1, B: 0, C: 2, D: 0, E: 0, M: 0, none: 1 },
    });
    expect(await admin.query(api.newsletterEditions.previewAudience, { segments: ['C', 'none'] })).toMatchObject({
      recipients: 3,
    });
  });

  it('a segmented edition reaches only consented subscribers of those segments', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, { ...EDITION, audience: { segments: ['C'] } });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({ audience: { segments: ['C'] } });

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });

    expect(sentTo()).toEqual(['c1@example.com', 'c2@example.com']);
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({ recipientCount: 2 });
  });

  it('an edition without audience reaches every consented subscriber and nobody else', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });

    expect(sentTo()).toEqual(['a1@example.com', 'c1@example.com', 'c2@example.com', 'legacy-ok@example.com']);
  });

  it('the audience of a draft can be changed, and cleared to everyone', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);
    await admin.mutation(api.newsletterEditions.update, { id, audience: { segments: ['A', 'none'] } });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      audience: { segments: ['A', 'none'] },
    });
    await admin.mutation(api.newsletterEditions.update, { id, audience: { segments: [] } });
    expect((await admin.query(api.newsletterEditions.getById, { id }))?.audience).toBeUndefined();
  });

  it('removes an optional section sent as null and keeps one left out of the update', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, {
      ...EDITION,
      communityHighlight: { content: 'Logro' },
      ctaSection: { title: 'Reserva', buttonText: 'Ir', url: 'https://www.toptech.es/oferta' },
    });

    await admin.mutation(api.newsletterEditions.update, { id, title: 'Otro título' });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      communityHighlight: { content: 'Logro' },
      ctaSection: { title: 'Reserva' },
    });

    await admin.mutation(api.newsletterEditions.update, { id, communityHighlight: null, ctaSection: null });
    const edition = await admin.query(api.newsletterEditions.getById, { id });
    expect(edition).not.toHaveProperty('communityHighlight');
    expect(edition).not.toHaveProperty('ctaSection');
    expect(edition?.title).toBe('Otro título');
  });
});

describe('newsletter sending', () => {
  const HOUR_MS = 60 * 60 * 1000;

  it('sends an edition once: a second trigger is refused and sends nothing', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);

    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: true,
      recipientCount: 4,
    });
    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: false,
      error: 'Already sent',
    });

    expect(batchSend).toHaveBeenCalledTimes(1);
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'sent',
      recipientCount: 4,
    });
  });

  async function seedMany(t: T, count: number) {
    await t.run(async (ctx) => {
      for (let i = 0; i < count; i++) {
        await ctx.db.insert('newsletterSubscribers', { subscribedAt: 1, email: `bulk${i}@example.com`, ...consented });
      }
    });
  }

  function timesSentPerAddress(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const { to } of sentEmails()) counts.set(to, (counts.get(to) ?? 0) + 1);
    return counts;
  }

  it('delivers page by page, one Resend batch each, and is sent only after the last page', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    await seedMany(t, 150);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);

    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: true,
      recipientCount: 154,
    });

    expect(batchSend).toHaveBeenCalledTimes(2);
    for (const [, options] of batchSend.mock.calls) {
      expect(options).toEqual({
        idempotencyKey: expect.stringMatching(new RegExp(`^career-drop-${id}-[0-9a-f]{32}$`)),
        batchValidation: 'permissive',
      });
    }
    expect([...timesSentPerAddress().values()].every((n) => n === 1)).toBe(true);
    expect(timesSentPerAddress().size).toBe(154);
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'sent',
      recipientCount: 154,
    });
  });

  it('a page Resend cannot take now marks the edition failed; sendNow resends only to who did not get it', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const admin = await seed(t);
    await seedMany(t, 150);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);
    batchSend.mockImplementationOnce(accepted).mockImplementationOnce(async () => ({
      data: null,
      error: { name: 'rate_limit_exceeded', message: 'slow down', statusCode: 429 },
    }));

    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toMatchObject({
      success: false,
    });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'failed',
      // The first page: 100 active rows, of which 97 have valid consent.
      recipientCount: 97,
      sendError: expect.stringContaining('transient'),
    });
    const rejected = batchSend.mock.calls[1];

    await admin.mutation(api.newsletterEditions.sendNow, { id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'sent',
      recipientCount: 154,
    });
    const retried = batchSend.mock.calls[2];
    // The same recipients, links and idempotency key as the rejected batch.
    expect(retried).toEqual(rejected);
    // Nobody from the accepted first page is sent the edition again.
    expect(batchSend).toHaveBeenCalledTimes(3);
    expect(timesSentPerAddress().size).toBe(154);
  });

  it('addresses Resend refuses for good are skipped with the reason, and the send goes on', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    await seedMany(t, 150);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);
    batchSend
      // Permissive batch: Resend sends all but the second email.
      .mockImplementationOnce(async (emails: unknown[]) => ({
        data: {
          data: emails.slice(1).map((_, i) => ({ id: `e${i}` })),
          errors: [{ index: 1, message: 'Invalid `to` field.' }],
        },
        error: null,
      }))
      .mockImplementationOnce(accepted);

    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: true,
      recipientCount: 153,
    });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'sent',
      recipientCount: 153,
      skippedCount: 1,
    });
    const skipped = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterUnsubscribeTokens').collect()).filter((r) => r.skippedAt !== undefined),
    );
    expect(skipped.map((r) => r.skipReason)).toEqual(['Invalid `to` field.']);
  });

  it('a whole batch refused as invalid fails the edition for a retry and skips nobody', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    await seedMany(t, 150);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);
    // Resend names sender problems (an unverified domain, a test-only key)
    // validation_error too; in permissive mode bad addresses come per email.
    batchSend.mockImplementationOnce(accepted).mockImplementationOnce(async () => ({
      data: null,
      error: { name: 'validation_error', message: 'The toptech.es domain is not verified.', statusCode: 403 },
    }));

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({ status: 'failed' });
    const skippedAfterFailure = await t.run(async (ctx) =>
      (await ctx.db.query('newsletterUnsubscribeTokens').collect()).filter((r) => r.skippedAt !== undefined),
    );
    expect(skippedAfterFailure).toHaveLength(0);

    batchSend.mockImplementationOnce(accepted);
    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'sent',
      recipientCount: 154,
    });
  });

  it('a failed edition can be edited only while nobody has received it, and the edit changes the batch keys', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    await seedMany(t, 150);
    const fail = async () => ({ data: null, error: { name: 'rate_limit_exceeded', message: 'x', statusCode: 429 } });

    // Nobody got it: editable, and the retry is a new request for Resend (no 409 for 24 h).
    const { id: untouched } = await admin.mutation(api.newsletterEditions.create, EDITION);
    batchSend.mockImplementationOnce(fail);
    await t.action(internal.newsletterEditions.sendEdition, { editionId: untouched });
    await admin.mutation(api.newsletterEditions.update, { id: untouched, title: 'Corregido' });
    await t.action(internal.newsletterEditions.sendEdition, { editionId: untouched });
    const [[, before], [, after]] = batchSend.mock.calls;
    expect(after.idempotencyKey).not.toBe(before.idempotencyKey);

    // The first page went out: the rest must get the same edition.
    const { id: partial } = await admin.mutation(api.newsletterEditions.create, EDITION);
    batchSend.mockImplementationOnce(accepted).mockImplementationOnce(fail);
    await t.action(internal.newsletterEditions.sendEdition, { editionId: partial });
    expect(await admin.query(api.newsletterEditions.getById, { id: partial })).toMatchObject({ status: 'failed' });
    await expect(admin.mutation(api.newsletterEditions.update, { id: partial, title: 'Otro' })).rejects.toThrow(
      /duplicate it instead/,
    );
  });

  it('the 5-minute cron marks a send that stopped without finishing as failed, for a retry', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id: stuck } = await admin.mutation(api.newsletterEditions.create, EDITION);
    const { id: running } = await admin.mutation(api.newsletterEditions.create, EDITION);
    await t.run(async (ctx) => {
      await ctx.db.patch(stuck, { status: 'sending', updatedAt: Date.now() - 31 * 60 * 1000 });
      await ctx.db.patch(running, { status: 'sending', updatedAt: Date.now() });
    });

    expect(await t.mutation(internal.newsletterEditions.checkScheduled, {})).toMatchObject({ stalled: 1 });
    expect(await admin.query(api.newsletterEditions.getById, { id: stuck })).toMatchObject({
      status: 'failed',
      sendError: expect.stringContaining('stopped'),
    });
    expect((await admin.query(api.newsletterEditions.getById, { id: running }))?.status).toBe('sending');
    expect(await admin.query(api.newsletterEditions.getStats, {})).toMatchObject({ sending: 1, failed: 1, draft: 0 });
    // A failed edition is retried like any other (the run itself is covered above).
    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: stuck })).toEqual({
      success: true,
      recipientCount: 4,
    });
  });

  it('an error while sending marks the edition failed so it can be retried', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);
    vi.stubEnv('RESEND_API_KEY', '');

    await expect(t.action(internal.newsletterEditions.sendEdition, { editionId: id })).rejects.toThrow(
      /RESEND_API_KEY/,
    );
    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      status: 'failed',
      sendError: expect.stringContaining('RESEND_API_KEY'),
    });

    vi.stubEnv('RESEND_API_KEY', 're_test');
    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: true,
      recipientCount: 4,
    });
  });

  it('while an edition is being sent it cannot be triggered again or edited, unless the run went quiet', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, EDITION);
    await t.run((ctx) => ctx.db.patch(id, { status: 'sending', updatedAt: Date.now() }));

    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: false,
      error: 'Already sending',
    });
    await expect(admin.mutation(api.newsletterEditions.sendNow, { id })).rejects.toThrow(/being sent/);
    await expect(admin.mutation(api.newsletterEditions.update, { id, title: 'Otro' })).rejects.toThrow(/being sent/);
    expect(batchSend).not.toHaveBeenCalled();

    await t.run((ctx) => ctx.db.patch(id, { updatedAt: Date.now() - 31 * 60 * 1000 }));
    expect(await t.action(internal.newsletterEditions.sendEdition, { editionId: id })).toEqual({
      success: true,
      recipientCount: 4,
    });
  });

  it('the cron sends only the scheduled editions that are due', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const admin = await seed(t);
    const create = async () => (await admin.mutation(api.newsletterEditions.create, EDITION)).id;
    const draft = await create();
    const later = await create();
    const due = await create();
    await admin.mutation(api.newsletterEditions.schedule, { id: later, scheduledFor: Date.now() + HOUR_MS });
    await admin.mutation(api.newsletterEditions.schedule, { id: due, scheduledFor: Date.now() + 1000 });
    vi.advanceTimersByTime(61_000); // `due` is now a minute late, `later` still ahead.

    expect(await t.mutation(internal.newsletterEditions.checkScheduled, {})).toEqual({
      checked: 2,
      triggered: 1,
      stalled: 0,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const statusOf = async (id: typeof due) => (await admin.query(api.newsletterEditions.getById, { id }))?.status;
    expect([await statusOf(draft), await statusOf(later), await statusOf(due)]).toEqual(['draft', 'scheduled', 'sent']);
    expect(batchSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      label: 'NEXT_PUBLIC_APP_URL with a trailing slash',
      env: { NEXT_PUBLIC_APP_URL: 'https://www.toptech.es/', SITE_URL: '' },
      base: 'https://www.toptech.es',
    },
    {
      label: 'only SITE_URL set',
      env: { NEXT_PUBLIC_APP_URL: '', SITE_URL: 'https://preview.toptech.test' },
      base: 'https://preview.toptech.test',
    },
  ])('puts every Career Drop link on the app origin ($label)', async ({ env, base }) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, {
      ...EDITION,
      featuredResource: { ...EDITION.featuredResource, url: '/es/diagnostico' },
      ctaSection: { title: 'CTA', buttonText: 'Ver precios', url: '/es/precios' },
    });

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });

    const sent = emailTo('a1@example.com');
    const [{ token }] = await t.run((ctx) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .filter((q) => q.eq(q.field('email'), 'a1@example.com'))
        .collect(),
    );
    expect(sent.html).toContain(`href="${base}/unsubscribe?token=${token}"`);
    expect(sent.headers['List-Unsubscribe']).toBe(`<${base}/api/unsubscribe?token=${token}>`);
    expect(sent.html).toContain(`href="${base}"`);
    // App-relative edition links (featured resource, CTA) are resolved too.
    expect(sent.html).toContain(`href="${base}/es/diagnostico"`);
    expect(sent.html).toContain(`href="${base}/es/precios"`);
  });

  it('sends protocol-relative edition links over https, not under the app origin', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, {
      ...EDITION,
      featuredResource: { ...EDITION.featuredResource, url: '//cdn.example.com/guide.pdf' },
    });

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });

    expect(emailTo('a1@example.com').html).toContain('href="https://cdn.example.com/guide.pdf"');
  });

  it('escapes every edition link for its href attribute exactly once', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, {
      ...EDITION,
      ctaSection: { title: 'CTA', buttonText: 'Ir', url: 'https://www.example.com/cta?q="x"&lang=es' },
    });
    // Both `create` and `update` store URLs as typed; the render escapes them once.
    await admin.mutation(api.newsletterEditions.update, {
      id,
      featuredResource: { ...EDITION.featuredResource, url: 'https://www.example.com/guide?a=1&b=2' },
    });

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });

    const { html } = emailTo('a1@example.com');
    expect(html).toContain('href="https://www.example.com/cta?q=&quot;x&quot;&amp;lang=es"');
    expect(html).toContain('href="https://www.example.com/guide?a=1&amp;b=2"');
  });

  // Typed by the admin; '&lt;3' is literal text, so one decode must leave it as typed.
  const TRICKY_TITLE = `Q&A: "<ATS>" tips & 'tricks' &lt;3`;

  it('re-saving an edition as the editor reads it changes nothing, in storage or in the email', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, {
      ...EDITION,
      title: TRICKY_TITLE,
      tipOfTheWeek: { title: 'R&D', content: 'Usa <b> & "comillas"' },
      ctaSection: { title: 'CTA', buttonText: 'Ir', url: 'https://www.example.com/cta?a=1&b=2' },
    });

    for (let save = 0; save < 3; save++) {
      const edition = await admin.query(api.newsletterEditions.getById, { id });
      await admin.mutation(api.newsletterEditions.update, {
        id,
        title: edition!.title,
        previewText: edition!.previewText,
        tipOfTheWeek: edition!.tipOfTheWeek,
        featuredResource: edition!.featuredResource,
        motivationalQuote: edition!.motivationalQuote,
        ctaSection: edition!.ctaSection,
      });
    }

    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      title: TRICKY_TITLE,
      tipOfTheWeek: { title: 'R&D', content: 'Usa <b> & "comillas"' },
      ctaSection: { url: 'https://www.example.com/cta?a=1&b=2' },
    });
    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });
    const { html } = emailTo('a1@example.com');
    expect(html).toContain('Q&amp;A: &quot;&lt;ATS&gt;&quot; tips &amp; &#39;tricks&#39; &amp;lt;3');
    expect(html).toContain('Usa &lt;b&gt; &amp; &quot;comillas&quot;');
    expect(html).toContain('href="https://www.example.com/cta?a=1&amp;b=2"');
  });

  it('an edition stored escaped before the fix reads, saves and sends as typed', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    // Written by the old `create` (escaped once) and then saved twice by the old `update`.
    const id = await t.run((ctx) =>
      ctx.db.insert('newsletterEditions', {
        editionNumber: 7,
        ...EDITION,
        title: 'Q&amp;amp;amp;A',
        tipOfTheWeek: { title: 'R&amp;amp;D', content: '&amp;lt;b&amp;gt;' },
        featuredResource: { ...EDITION.featuredResource, url: 'https://www.example.com/g?a=1&amp;amp;b=2' },
        status: 'draft',
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    expect(await admin.query(api.newsletterEditions.getById, { id })).toMatchObject({
      title: 'Q&A',
      tipOfTheWeek: { title: 'R&D', content: '<b>' },
      featuredResource: { url: 'https://www.example.com/g?a=1&b=2' },
    });
    await admin.mutation(api.newsletterEditions.update, { id, previewText: 'Nuevo & mejor' });
    const stored = await t.run((ctx) => ctx.db.get(id));
    expect(stored).toMatchObject({ contentFormat: 'raw', title: 'Q&A', previewText: 'Nuevo & mejor' });
    expect(stored?.tipOfTheWeek).toEqual({ title: 'R&D', content: '<b>' });

    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });
    const { html, subject } = emailTo('a1@example.com');
    expect(subject).toBe('Career Drop #7: Q&A');
    expect(html).toContain('Q&amp;A');
    expect(html).not.toContain('&amp;amp;');
    expect(html).toContain('href="https://www.example.com/g?a=1&amp;b=2"');
  });

  it.each([
    {
      label: 'an edition',
      send: (t: T, editionId: Id<'newsletterEditions'>) =>
        t.action(internal.newsletterEditions.sendEdition, { editionId }),
      to: 'a1@example.com',
      prefix: '',
    },
    {
      label: 'the admin test send',
      send: (t: T, editionId: Id<'newsletterEditions'>) =>
        t.action(internal.newsletterEditions.sendEditionToAdmins, { editionId }),
      to: 'admin@example.com',
      prefix: '[TEST] ',
    },
  ])('$label has a plain-text subject while the body keeps the title escaped', async ({ send, to, prefix }) => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id, editionNumber } = await admin.mutation(api.newsletterEditions.create, {
      ...EDITION,
      title: TRICKY_TITLE,
    });

    await send(t, id);

    const email = emailTo(to);
    expect(email.subject).toBe(`Career Drop #${editionNumber}: ${prefix}${TRICKY_TITLE}`);
    expect(email.html).toContain(`${prefix}Q&amp;A: &quot;&lt;ATS&gt;&quot; tips &amp; &#39;tricks&#39; &amp;lt;3`);
    expect(email.html).not.toContain('<ATS>');
  });

  it.each([
    ['the resource when it is the only action', undefined, 'Abrir la herramienta'],
    [
      "the edition's own button when it has one",
      { title: 'Prueba', buttonText: 'Empezar', url: '/precios' },
      'Empezar',
    ],
  ])('fills one button per email: %s', async (_case, ctaSection, filled) => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id } = await admin.mutation(api.newsletterEditions.create, { ...EDITION, ctaSection });
    await t.action(internal.newsletterEditions.sendEdition, { editionId: id });

    const { html, subject } = emailTo('c1@example.com');
    const buttons = [...html.matchAll(/<a [^>]*display: inline-block[^>]*>\s*([^<]+?)\s*<\/a>/g)].map((m) => m[1]);
    expect(buttons).toEqual([filled]);
    expect(html).toContain('Abrir la herramienta');
    expect(html).toContain('Darme de baja');
    expect(`${subject}${html}`).not.toMatch(/\p{Extended_Pictographic}|text-transform|border-left/u);
  });

  it('a sent edition cannot be sent, edited or rescheduled, and nothing is scheduled in the past', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    const { id: sent } = await admin.mutation(api.newsletterEditions.create, EDITION);
    await t.action(internal.newsletterEditions.sendEdition, { editionId: sent });

    await expect(admin.mutation(api.newsletterEditions.sendNow, { id: sent })).rejects.toThrow(/Edition already sent/);
    await expect(admin.mutation(api.newsletterEditions.update, { id: sent, title: 'Otro título' })).rejects.toThrow(
      /Cannot edit a sent edition/,
    );
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: sent, scheduledFor: Date.now() + HOUR_MS }),
    ).rejects.toThrow(/Cannot schedule a sent edition/);

    const { id: draft } = await admin.mutation(api.newsletterEditions.create, EDITION);
    await expect(
      admin.mutation(api.newsletterEditions.schedule, { id: draft, scheduledFor: Date.now() - 60_000 }),
    ).rejects.toThrow(/Scheduled time must be in the future/);
    expect(await admin.query(api.newsletterEditions.getById, { id: draft })).toMatchObject({ status: 'draft' });
  });
});

describe('unsubscribe link', () => {
  it('refuses an unknown or expired token and leaves the subscriber active', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', { email: 'sub@example.com', subscribedAt: 1, ...consented });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'sub@example.com',
        token: 'expired-token',
        createdAt: now - 400 * 24 * 60 * 60 * 1000,
        expiresAt: now - 1,
        used: false,
      });
    });

    expect(await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: 'unknown-token' })).toEqual({
      success: false,
      errorCode: 'invalidToken',
      error: 'Token inválido',
    });
    expect(await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token: 'expired-token' })).toEqual({
      success: false,
      errorCode: 'expired',
      error: 'Este enlace ha expirado',
    });
    const [subscriber] = await t.run((ctx) => ctx.db.query('newsletterSubscribers').collect());
    expect(subscriber.status).toBe('active');
  });
});

describe('legacy consent review', () => {
  it('marks only rows without recorded consent, normalizing the email, and reports what it skipped', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', { email: 'old@example.com', subscribedAt: 1, status: 'active' });
      await ctx.db.insert('newsletterSubscribers', { email: 'new@example.com', subscribedAt: 1, ...consented });
    });

    const result = await t.mutation(internal.newsletter.markLegacyConsent, {
      entries: [
        { email: ' Old@Example.com ', verdict: 'valid' },
        { email: 'new@example.com', verdict: 'invalid' },
        { email: 'missing@example.com', verdict: 'valid' },
      ],
    });

    expect(result).toEqual({ marked: 1, hasRecordedConsent: 1, notFound: 1 });
    const rows = await t.run((ctx) => ctx.db.query('newsletterSubscribers').collect());
    expect(rows.map((r) => [r.email, r.legacyConsent])).toEqual([
      ['old@example.com', 'valid'],
      ['new@example.com', undefined],
    ]);
  });
});

describe('consent precedence', () => {
  it('a fresh own opt-in wins over a negative legacy review, and an admin re-subscribe never counts', async () => {
    const t = makeConvexTest();
    const admin = await seed(t);
    await t.run(async (ctx) => {
      // Reviewed invalid, then opted in themselves through the footer double opt-in.
      await ctx.db.insert('newsletterSubscribers', {
        email: 'reoptin@example.com',
        subscribedAt: 1,
        status: 'active',
        legacyConsent: 'invalid',
        source: 'footer',
        consentVersion: '2026-10-20',
      });
      // Reviewed valid, then re-activated by an admin: an operator action is not consent.
      await ctx.db.insert('newsletterSubscribers', {
        email: 'readded@example.com',
        subscribedAt: 1,
        status: 'active',
        legacyConsent: 'valid',
        source: 'admin',
      });
    });
    const emails = (await newsletterRecipients(t)).map((r) => r.email);
    expect(emails).toContain('reoptin@example.com');
    expect(emails).not.toContain('readded@example.com');
    expect((await admin.query(api.newsletterEditions.previewAudience, {})).recipients).toBe(5);
  });
});
