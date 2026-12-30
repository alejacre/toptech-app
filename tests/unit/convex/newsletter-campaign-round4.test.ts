// @vitest-environment node
import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { isProBuyer, splitBucketOf } from '../../../convex/lib/campaignAudience';
import { makeConvexTest } from '../_convex-test-setup';

/** Campaign sends: Pro buyers, buckets and batch recording. */

const { emailSend, batchSend } = vi.hoisted(() => ({ emailSend: vi.fn(), batchSend: vi.fn() }));
vi.mock('resend', () => ({
  Resend: class {
    batch = { send: batchSend };
    emails = { send: emailSend };
  },
}));

type T = ReturnType<typeof makeConvexTest>;
type Client = ReturnType<T['withIdentity']>;
type Message = { to: string; subject: string; tags?: Array<{ name: string; value: string }> };

let inbox: Message[] = [];
let counter = 0;
async function resendFake(message: Message) {
  inbox.push(message);
  return { data: { id: `id-${++counter}` }, error: null, headers: null };
}

const consented = { status: 'active', source: 'footer', consentVersion: '2026-10-20' } as const;
const BODY = { body: 'Hola, {nombre}:\n\nPrueba\n\nLaura' };
const TEMPLATE = {
  title: 'Career Drop',
  previewText: 'p',
  tipOfTheWeek: { title: 't', content: 'c' },
  featuredResource: { title: 'r', description: 'd', url: '/recursos', type: 'guide' as const },
  motivationalQuote: { quote: 'q', author: 'a' },
};

async function seedAdmin(t: T): Promise<Client> {
  const id = await t.run((ctx) =>
    ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true, canonicalEmailKey: 'admin@example.com' }),
  );
  return t.withIdentity({ subject: id as string });
}
const addSubscriber = (t: T, email: string, fields: Partial<Doc<'newsletterSubscribers'>> = {}) =>
  t.run((ctx) => ctx.db.insert('newsletterSubscribers', { email, subscribedAt: 1, ...consented, ...fields }));
const sendEdition = (t: T, editionId: Id<'newsletterEditions'>) =>
  t.action(internal.newsletterEditions.sendEdition, { editionId });
const plain = (admin: Client, title: string, extra: Record<string, unknown> = {}) =>
  admin.mutation(api.newsletterCampaign.createPlain, { ...BODY, title, subject: `Asunto ${title}`, ...extra });
function emailsIn(key: string, arm: 'a' | 'b' | 'rest', count: number): string[] {
  const found: string[] = [];
  for (let i = 0; found.length < count; i++) {
    const email = `${arm}${i}@example.com`;
    if (splitBucketOf(key, email) === arm) found.push(email);
  }
  return found;
}
function signed(body: string, svixId: string) {
  const key = Buffer.from(process.env.RESEND_WEBHOOK_SECRET!.slice('whsec_'.length), 'base64');
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', key).update(`${svixId}.${ts}.${body}`).digest('base64');
  return {
    method: 'POST',
    headers: { 'svix-id': svixId, 'svix-timestamp': String(ts), 'svix-signature': `v1,${sig}` },
    body,
  };
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_SEND_INTERVAL_MS', '0');
  inbox = [];
  emailSend.mockReset();
  emailSend.mockImplementation(resendFake);
  batchSend.mockReset();
  batchSend.mockImplementation(async (emails: Message[]) => ({
    data: { data: emails.map(() => ({ id: `b-${++counter}` })) },
    error: null,
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('isProBuyer', () => {
  it('treats only the known ambiguity as a buyer (warning without the address) and lets any other error propagate', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'twin@example.com', canonicalEmailKey: 'twin@example.com' });
      await ctx.db.insert('users', { email: 'Twin+x@example.com' });
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await t.run((ctx) => isProBuyer(ctx.db, 'twin@example.com'))).toBe(true);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('twin');

    // A read failure is not "a buyer": it fails the caller.
    await expect(
      t.run((ctx) => {
        const broken = new Proxy(ctx.db, {
          get(target, prop, receiver) {
            if (prop === 'query') {
              return (table: string) => {
                if (table === 'users') throw new Error('read failed');
                return target.query(table as never);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
        return isProBuyer(broken, 'someone@example.com');
      }),
    ).rejects.toThrow(/read failed/);
  });

  it('reads the un-keyed users once per transaction, not once per subscriber', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) await ctx.db.insert('users', { email: `legacy${i}@example.com` });
    });
    const unkeyedScans = await t.run(async (ctx) => {
      let scans = 0;
      const counting = new Proxy(ctx.db, {
        get(target, prop, receiver) {
          if (prop === 'query') {
            return (table: string) => {
              const query = target.query(table as never);
              if (table !== 'users') return query;
              return new Proxy(query, {
                get(q, qp, qr) {
                  if (qp === 'withIndex') {
                    return (name: string, range: unknown) => {
                      if (
                        name === 'by_canonicalEmailKey' &&
                        ['undefined', 'void 0'].some((none) => String(range).includes(none))
                      )
                        scans++;
                      return (q as unknown as { withIndex: (n: string, r: unknown) => unknown }).withIndex(name, range);
                    };
                  }
                  return Reflect.get(q, qp, qr);
                },
              });
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      for (let i = 0; i < 5; i++) await isProBuyer(counting, `person${i}@example.com`);
      return scans;
    });
    expect(unkeyedScans).toBe(1);
  });
});

describe('abandonArm eligibility', () => {
  it('ignores attempts past the replay window and uses the arm filters (a recipient who became a Pro buyer)', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const [expired, nowPro] = emailsIn('ab4', 'a', 2);
    await addSubscriber(t, expired);
    await addSubscriber(t, nowPro);
    const arm = await plain(admin, 'arm', {
      audience: { segments: [], split: { key: 'ab4', arm: 'a' }, excludeProBuyers: true },
    });
    await t.run(async (ctx) => {
      for (const [email, extra] of [
        [expired, { attemptExpiredAt: Date.now() }],
        [nowPro, {}],
      ] as const) {
        await ctx.db.insert('newsletterUnsubscribeTokens', {
          email,
          token: `t-${email.slice(0, 4)}`,
          createdAt: 1,
          used: false,
          editionId: arm.id,
          attemptedAt: Date.now(),
          ...extra,
        });
      }
      await ctx.db.patch(arm.id, { status: 'failed' });
    });
    await expect(admin.mutation(api.newsletterCampaign.abandonArm, { id: arm.id })).rejects.toThrow(/sendNow first/);
    // Still consented and not suppressed, but now a Pro buyer: the arm's filter leaves them out.
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: nowPro, canonicalEmailKey: nowPro });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
      } as never);
    });
    expect(await admin.mutation(api.newsletterCampaign.abandonArm, { id: arm.id })).toEqual({
      success: true,
      abandoned: true,
    });
  });
});

describe('expired follow-up slots', () => {
  it('a slot marked attempt-expired is no longer due, and the sweep never reschedules it', async () => {
    const t = makeConvexTest();
    vi.useFakeTimers();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'ana@example.com');
    const { id } = await plain(admin, 'E03');
    await admin.mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
      enabled: true,
      editionId: id,
      sendBefore: Date.now() + 5 * 86_400_000,
    });
    const slotId = await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'ana@example.com',
        token: 't-slot',
        createdAt: 1,
        used: false,
        editionId: id,
        automation: 'diagnosticFollowUp',
        attemptedAt: Date.now() - 24 * 60 * 60 * 1000,
        followUpAttempts: 1,
        followUpDueAt: Date.now() - 60 * 60 * 1000,
      }),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await t.mutation(internal.newsletterEditions.claimRecipientSend, { tokenId: slotId });
    const slot = await t.run((ctx) => ctx.db.get(slotId));
    expect(slot?.attemptExpiredAt).toEqual(expect.any(Number));
    expect(slot?.followUpDueAt).toBeUndefined();
    // Even with a stale due time, the sweep treats it as done.
    await t.run((ctx) => ctx.db.patch(slotId, { followUpDueAt: Date.now() - 60 * 60 * 1000 }));
    expect(await t.mutation(internal.newsletterCampaign.sweepDiagnosticFollowUps, {})).toEqual({
      looked: 1,
      rescheduled: 0,
    });
  });
});

describe('template sends and the webhook', () => {
  it('a Career Drop batch carries the edition tag, so an early event for it is parked and applied later', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    await addSubscriber(t, 'reader@example.com');
    const { id } = await admin.mutation(api.newsletterEditions.create, TEMPLATE);
    await sendEdition(t, id);
    const sent = batchSend.mock.calls[0][0] as Message[];
    expect(sent[0].tags).toEqual([{ name: 'edition_id', value: id }]);

    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${randomBytes(24).toString('base64')}`);
    const body = JSON.stringify({
      type: 'email.opened',
      data: { email_id: 'early-template', tags: { edition_id: id } },
    });
    expect((await t.fetch('/resend/webhook', signed(body, 'evt_tpl'))).status).toBe(200);
    expect(await t.run((ctx) => ctx.db.query('newsletterWebhookEvents').collect())).toEqual([
      expect.objectContaining({ svixId: 'evt_tpl', parked: true }),
    ]);
  });
});

describe('excludeReceivedEditionIds', () => {
  it('refuses the edition itself, and names the right field for an unknown edition', async () => {
    const t = makeConvexTest();
    const admin = await seedAdmin(t);
    const { id } = await plain(admin, 'self');
    await expect(
      admin.mutation(api.newsletterCampaign.updatePlain, {
        id,
        audience: { segments: [], excludeReceivedEditionIds: [id] },
      }),
    ).rejects.toThrow(/propia edición/);
    const gone = await plain(admin, 'gone');
    await admin.mutation(api.newsletterEditions.deleteEdition, { id: gone.id });
    await expect(
      admin.mutation(api.newsletterCampaign.updatePlain, {
        id,
        audience: { segments: [], excludeReceivedEditionIds: [gone.id] },
      }),
    ).rejects.toThrow(/^.*excludeReceivedEditionIds: edición no encontrada/);
  });
});
