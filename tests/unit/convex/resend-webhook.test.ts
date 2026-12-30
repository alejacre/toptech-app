// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Webhook } from 'standardwebhooks';
import { internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;

/**
 * A fresh Standard Webhooks secret per run: 24 random bytes, base64, with the
 * prefix added here. No secret value exists in the source.
 */
function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `whsec_${btoa(String.fromCharCode(...bytes))}`;
}
const SECRET = randomSecret();

/** Resend-shaped event payloads (https://resend.com/docs/dashboard/webhooks/event-types). */
function resendEvent(type: string, emailId: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    type,
    created_at: '2026-11-29T08:05:00.000Z',
    data: {
      created_at: '2026-11-29T08:00:00.000Z',
      email_id: emailId,
      from: 'Laura · TŌPTĒCH <laura@toptech.es>',
      to: ['ana@example.com'],
      subject: 'Hola, Ana',
      ...extra,
    },
  });
}

/** A request signed the way Resend signs, by the official Standard Webhooks library. */
async function signedRequest(body: string, svixId: string, timestamp = Math.floor(Date.now() / 1000), secret = SECRET) {
  const signed = new Webhook(secret).sign(svixId, new Date(timestamp * 1000), body);
  const signature = signed.slice('v1,'.length);
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'svix-id': svixId,
      'svix-timestamp': String(timestamp),
      'svix-signature': `v1,${signature}`,
      'content-length': String(new TextEncoder().encode(body).byteLength),
    },
    body,
  };
}

/** Resend email ids are opaque UUIDs. */
const MESSAGE_IDS: Record<string, string> = {
  'ana@example.com': '4ef9a417-02e9-4d39-ad75-9611e0fcc33c',
  'luis@example.com': '9b1e2c3d-7f0a-4b5c-8d6e-1a2b3c4d5e6f',
};
const ANA = MESSAGE_IDS['ana@example.com'];
const LUIS = MESSAGE_IDS['luis@example.com'];

async function seed(t: T) {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  const admin = t.withIdentity({ subject: adminId as string });
  const { id } = await admin.mutation(api.newsletterCampaign.createPlain, {
    title: 'E01 a',
    subject: 'Hola',
    body: 'Hola',
  });
  await t.run(async (ctx) => {
    for (const email of ['ana@example.com', 'luis@example.com']) {
      await ctx.db.insert('newsletterSubscribers', {
        email,
        subscribedAt: 1,
        status: 'active',
        source: 'footer',
        consentVersion: '2026-10-20',
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email,
        token: `tok-${email}`,
        createdAt: 1,
        used: false,
        editionId: id,
        deliveredAt: 1,
        resendMessageId: MESSAGE_IDS[email],
      });
    }
  });
  return { admin, editionId: id as Id<'newsletterEditions'> };
}

const subscriber = (t: T, email: string) =>
  t.run((ctx) =>
    ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first(),
  );

beforeEach(() => {
  vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('signature check (cross-checked with the standardwebhooks library)', () => {
  it('accepts a body the library signed with a random secret, and refuses a tampered body, another secret and an old or future timestamp', async () => {
    const t = makeConvexTest();
    await seed(t);
    const body = resendEvent('email.opened', ANA);
    expect((await t.fetch('/resend/webhook', await signedRequest(body, 'evt_ok'))).status).toBe(200);

    const tampered = await signedRequest(body, 'evt_tampered');
    const altered = body.replace('email.opened', 'email.clicked');
    expect(
      (
        await t.fetch('/resend/webhook', {
          ...tampered,
          body: altered,
          headers: { ...tampered.headers, 'content-length': String(new TextEncoder().encode(altered).byteLength) },
        })
      ).status,
    ).toBe(401);

    const otherSecret = await signedRequest(body, 'evt_other', undefined, randomSecret());
    expect((await t.fetch('/resend/webhook', otherSecret)).status).toBe(401);

    const now = Math.floor(Date.now() / 1000);
    expect((await t.fetch('/resend/webhook', await signedRequest(body, 'evt_old', now - 6 * 60))).status).toBe(401);
    expect((await t.fetch('/resend/webhook', await signedRequest(body, 'evt_future', now + 6 * 60))).status).toBe(401);
    // Inside the ±5 minute window it is accepted.
    expect((await t.fetch('/resend/webhook', await signedRequest(body, 'evt_recent', now - 4 * 60))).status).toBe(200);

    // Several signatures (secret rotation): any v1 match is enough.
    const rotated = await signedRequest(body, 'evt_rotated');
    rotated.headers['svix-signature'] = `v1,AAAA ${rotated.headers['svix-signature']}`;
    expect((await t.fetch('/resend/webhook', rotated)).status).toBe(200);

    const events = await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect());
    expect(events.map((e) => e.svixId).sort()).toEqual(['evt_ok', 'evt_recent', 'evt_rotated']);
  });

  it('refuses every request while the configured secret is malformed (fails closed)', async () => {
    const t = makeConvexTest();
    await seed(t);
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'not base64 !!');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(
      (await t.fetch('/resend/webhook', await signedRequest(resendEvent('email.opened', ANA), 'evt_bad'))).status,
    ).toBe(401);
    expect(JSON.stringify(error.mock.calls)).not.toContain('not base64');
    error.mockRestore();
  });
});

describe('Resend webhook', () => {
  it('records unique opens and clicks per delivery and reports them per edition', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);

    const open = await signedRequest(resendEvent('email.opened', ANA), 'evt_1');
    expect((await t.fetch('/resend/webhook', open)).status).toBe(200);
    // A second open of the same email is not a second unique open.
    const reopen = await signedRequest(resendEvent('email.opened', ANA), 'evt_2');
    expect((await t.fetch('/resend/webhook', reopen)).status).toBe(200);
    // A click without a recorded open counts as both.
    const click = await signedRequest(
      resendEvent('email.clicked', LUIS, { click: { link: 'https://www.toptech.es/diagnostico' } }),
      'evt_3',
    );
    expect((await t.fetch('/resend/webhook', click)).status).toBe(200);
    // Events for emails that are not edition deliveries are accepted and ignored.
    const other = await signedRequest(resendEvent('email.opened', 'msg-transactional'), 'evt_4');
    expect((await t.fetch('/resend/webhook', other)).status).toBe(200);

    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [editionId] })).toEqual([
      expect.objectContaining({
        accepted: 2,
        // No `email.delivered` event yet: rates are over what Resend accepted.
        delivered: 0,
        rateBase: 'accepted',
        uniqueOpens: 2,
        uniqueClicks: 1,
        bounces: 0,
        complaints: 0,
        openRate: 100,
        clickRate: 50,
      }),
    ]);
  });

  it('refuses an unsigned, a wrongly signed and a replayed request, and processes each svix-id once', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const body = resendEvent('email.opened', ANA);

    const unsigned = await signedRequest(body, 'evt_unsigned');
    delete (unsigned.headers as Record<string, string>)['svix-signature'];
    expect((await t.fetch('/resend/webhook', unsigned)).status).toBe(401);
    const forged = await signedRequest(body, 'evt_x');
    forged.headers['svix-signature'] = 'v1,Zm9yZ2Vk';
    expect((await t.fetch('/resend/webhook', forged)).status).toBe(401);
    // A captured request replayed outside the 5-minute window.
    const stale = await signedRequest(body, 'evt_old', Math.floor(Date.now() / 1000) - 3600);
    expect((await t.fetch('/resend/webhook', stale)).status).toBe(401);
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [editionId] })).toMatchObject([
      { uniqueOpens: 0 },
    ]);

    // The same delivery sent twice (a Resend retry) is applied once.
    const once = await signedRequest(body, 'evt_dup');
    expect((await t.fetch('/resend/webhook', once)).status).toBe(200);
    expect((await t.fetch('/resend/webhook', once)).status).toBe(200);
    const events = await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect());
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual(expect.objectContaining({ svixId: 'evt_dup', type: 'email.opened' }));
    // No address or payload is stored with the dedupe key.
    expect(JSON.stringify(events[0])).not.toContain('ana@');
  });

  it('fails closed while the secret is not configured', async () => {
    const t = makeConvexTest();
    await seed(t);
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
    const request = await signedRequest(resendEvent('email.opened', ANA), 'evt_1');
    expect((await t.fetch('/resend/webhook', request)).status).toBe(503);
    expect(await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect())).toHaveLength(0);
  });

  it('a Permanent bounce or a complaint suppresses the address; Transient and Undetermined do not', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);

    for (const [svixId, type] of [
      ['evt_soft', 'Transient'],
      ['evt_unknown', 'Undetermined'],
    ]) {
      const soft = await signedRequest(resendEvent('email.bounced', ANA, { bounce: { type, message: 'x' } }), svixId);
      expect((await t.fetch('/resend/webhook', soft)).status).toBe(200);
    }
    expect((await subscriber(t, 'ana@example.com'))?.deliverySuppressedAt).toBeUndefined();

    const hard = await signedRequest(
      resendEvent('email.bounced', ANA, { bounce: { type: 'Permanent', subType: 'General' } }),
      'evt_hard',
    );
    expect((await t.fetch('/resend/webhook', hard)).status).toBe(200);
    expect(await subscriber(t, 'ana@example.com')).toMatchObject({ deliverySuppressedReason: 'bounced' });

    const complaint = await signedRequest(resendEvent('email.complained', LUIS), 'evt_spam');
    expect((await t.fetch('/resend/webhook', complaint)).status).toBe(200);
    expect(await subscriber(t, 'luis@example.com')).toMatchObject({ deliverySuppressedReason: 'complained' });

    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [editionId] })).toMatchObject([
      { bounces: 1, complaints: 1 },
    ]);
    // Later editions skip both.
    expect(await admin.query(api.newsletterEditions.previewAudience, {})).toMatchObject({ recipients: 0 });
    const next = await admin.mutation(api.newsletterCampaign.createPlain, {
      title: 'E02',
      subject: 'Hola',
      body: 'Hola',
    });
    expect(await admin.action(api.newsletterCampaign.previewCampaignAudience, { editionId: next.id })).toMatchObject({
      recipients: 0,
      excludedBy: { suppressed: 2 },
    });
  });

  it('caps the body at 64 KiB, with or without Content-Length', async () => {
    const t = makeConvexTest();
    await seed(t);
    // No Content-Length (chunked): accepted, read through the capped stream.
    const request = await signedRequest(resendEvent('email.opened', ANA), 'evt_len');
    delete (request.headers as Record<string, string>)['content-length'];
    expect((await t.fetch('/resend/webhook', request)).status).toBe(200);
    const bigChunked = await signedRequest(
      resendEvent('email.opened', ANA, { pad: 'x'.repeat(70 * 1024) }),
      'evt_chunked',
    );
    delete (bigChunked.headers as Record<string, string>)['content-length'];
    expect((await t.fetch('/resend/webhook', bigChunked)).status).toBe(413);
    const big = await signedRequest(resendEvent('email.opened', ANA, { pad: 'x'.repeat(70 * 1024) }), 'evt_big');
    expect((await t.fetch('/resend/webhook', big)).status).toBe(413);
    // A declared length that lies about a larger body is caught on the bytes.
    const lying = await signedRequest(resendEvent('email.opened', ANA, { pad: 'x'.repeat(70 * 1024) }), 'evt_lie');
    lying.headers['content-length'] = '100';
    expect((await t.fetch('/resend/webhook', lying)).status).toBe(413);
    expect((await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect())).map((e) => e.svixId)).toEqual([
      'evt_len',
    ]);
  });

  it('does not count a click on the unsubscribe link', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    for (const [svixId, link] of [
      ['evt_u1', 'https://www.toptech.es/unsubscribe?token=tok-ana%40example.com'],
      ['evt_u2', 'https://www.toptech.es/en/unsubscribe?token=x'],
      ['evt_u3', 'https://www.toptech.es/api/unsubscribe?token=x'],
    ]) {
      const click = await signedRequest(resendEvent('email.clicked', ANA, { click: { link } }), svixId);
      expect((await t.fetch('/resend/webhook', click)).status).toBe(200);
    }
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [editionId] })).toMatchObject([
      { uniqueClicks: 0, uniqueOpens: 0 },
    ]);
  });

  it('parks a campaign-tagged event that matches no delivery yet, and applies it once the delivery is recorded', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    const early = 'c0ffee00-0000-4000-8000-000000000001';
    await t.run(async (ctx) => {
      await ctx.db.insert('newsletterSubscribers', {
        email: 'early@example.com',
        subscribedAt: 1,
        status: 'active',
        source: 'footer',
        consentVersion: '2026-10-20',
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'early@example.com',
        token: 'tok-early',
        createdAt: 1,
        used: false,
        editionId,
      });
    });
    // Tagged as a campaign email, but its token cannot be joined yet.
    const open = await signedRequest(
      resendEvent('email.opened', early, { tags: { edition_id: editionId, token_id: 'not-yet-known' } }),
      'evt_early',
    );
    expect((await t.fetch('/resend/webhook', open)).status).toBe(200);
    expect(await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect())).toEqual([
      expect.objectContaining({ svixId: 'evt_early', parked: true }),
    ]);

    await t.mutation(internal.newsletterEditions.recordDeliveries, {
      editionId,
      emails: ['early@example.com'],
      messageIds: [{ email: 'early@example.com', id: early }],
    });
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [editionId] })).toMatchObject([
      { accepted: 3, uniqueOpens: 1 },
    ]);
    expect(await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect())).toEqual([
      expect.objectContaining({ svixId: 'evt_early', parked: false }),
    ]);
  });

  it("suppresses by the delivery's subscriber row, whatever the email casing", async () => {
    const t = makeConvexTest();
    await seed(t);
    const mixedId = await t.run(async (ctx) => {
      const subscriberId = await ctx.db.insert('newsletterSubscribers', {
        email: 'Mixed@Example.com',
        subscribedAt: 1,
        status: 'active',
        source: 'footer',
        consentVersion: '2026-10-20',
      });
      await ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'mixed@example.com',
        token: 'tok-mixed',
        createdAt: 1,
        used: false,
        deliveredAt: 1,
        resendMessageId: 'mixed-msg',
        subscriberId,
      });
      return subscriberId;
    });
    const complaint = await signedRequest(resendEvent('email.complained', 'mixed-msg'), 'evt_mixed');
    expect((await t.fetch('/resend/webhook', complaint)).status).toBe(200);
    expect(await t.run((ctx) => ctx.db.get(mixedId))).toMatchObject({ deliverySuppressedReason: 'complained' });
  });

  it('counts accepted, delivered, all bounces and permanent bounces apart; rates move to delivered once known', async () => {
    const t = makeConvexTest();
    const { admin, editionId } = await seed(t);
    for (const [svixId, type, extra] of [
      ['evt_d1', 'email.delivered', {}],
      ['evt_o1', 'email.opened', {}],
      ['evt_b2', 'email.bounced', { bounce: { type: 'Transient' } }],
    ] as const) {
      const id = svixId === 'evt_b2' ? LUIS : ANA;
      expect((await t.fetch('/resend/webhook', await signedRequest(resendEvent(type, id, extra), svixId))).status).toBe(
        200,
      );
    }
    expect(await admin.query(api.newsletterCampaign.getEditionStats, { ids: [editionId] })).toEqual([
      expect.objectContaining({
        accepted: 2,
        delivered: 1,
        bounces: 1,
        hardBounces: 0,
        rateBase: 'delivered',
        openRate: 100,
      }),
    ]);
  });

  it('records an untagged event that matches nothing (transactional mail) as unmatched, never parked', async () => {
    const t = makeConvexTest();
    await seed(t);
    const request = await signedRequest(resendEvent('email.opened', 'auth-code-email'), 'evt_tx');
    expect((await t.fetch('/resend/webhook', request)).status).toBe(200);
    const events = await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect());
    expect(events).toHaveLength(1);
    expect(events[0].parked).toBeUndefined();
    // Deduped like any other.
    expect((await t.fetch('/resend/webhook', request)).status).toBe(200);
    expect(await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect())).toHaveLength(1);
  });
});
