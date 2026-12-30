import { v } from 'convex/values';
import { env as generatedEnv, httpAction, internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import { applyDeliveryEvent, applyParkedEvents, TRACKED_TYPES } from './lib/deliveryEvents';
import { JOB_SEARCH_STREAM_TAG } from './lib/email/env';
import { Webhook, WebhookVerificationError } from 'standardwebhooks';

/**
 * Resend webhook (`POST /resend/webhook` on the Convex site URL). Every
 * request is checked against `RESEND_WEBHOOK_SECRET` with the official
 * Standard Webhooks library (the svix scheme Resend signs with; ±5-minute
 * window) before anything is parsed, and processed once per `svix-id`. Opens,
 * clicks, bounces and complaints are joined to the edition delivery by
 * Resend's email id (`newsletterUnsubscribeTokens.resendMessageId`); an event
 * that arrives before its delivery is recorded is parked and applied by
 * `recordDeliveries`. Job-search reminders (tag `stream=job_search`) join the
 * same way, through the token row their send created. A `Permanent` bounce, a
 * complaint or `email.suppressed` suppresses the address for later sends (and turns a reminder
 * recipient's reminders off). Nothing from the payload is logged. See
 *.
 */

export const MAX_BODY_BYTES = 64 * 1024;

type ResendEvent = {
  type?: unknown;
  data?: {
    email_id?: unknown;
    bounce?: { type?: unknown };
    click?: { link?: unknown };
    /** Resend echoes the tags the email was sent with (`edition_id`, `token_id` on plain sends; `stream`, `token_id` on reminders). */
    tags?: unknown;
  };
};

/** The body as text, or null once it passes `cap` bytes (read as a stream, never buffered past the cap). */
export async function readCapped(request: Request, cap: number): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** A click on the email's own unsubscribe page (`/unsubscribe`, `/en/unsubscribe`, `/api/unsubscribe`). */
export function isUnsubscribeLink(link: unknown): boolean {
  if (typeof link !== 'string') return false;
  try {
    return /^(?:\/[a-z]{2})?(?:\/api)?\/unsubscribe\/?$/.test(new URL(link).pathname);
  } catch {
    return false;
  }
}

/**
 * Whether Resend signed this body: Standard Webhooks `Webhook.verify` on the
 * svix headers (Resend sends them `svix-*`; the library reads `webhook-*`). It
 * refuses a missing header, a bad signature and a timestamp more than 5
 * minutes off. A malformed secret answers false too, so the route fails closed.
 */
export function isSigned(secret: string, headers: Headers, body: string): boolean {
  const id = headers.get('svix-id');
  const timestamp = headers.get('svix-timestamp');
  const signature = headers.get('svix-signature');
  if (!id || !timestamp || !signature) return false;
  try {
    new Webhook(secret).verify(
      body,
      { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature },
      { jsonParse: false },
    );
    return true;
  } catch (error) {
    if (error instanceof WebhookVerificationError) return false;
    // Anything else is a secret the library cannot decode: refuse, never accept.
    console.error('Resend webhook secret could not be used to verify');
    return false;
  }
}

export const handle = httpAction(async (ctx, request) => {
  // The generated `env` is `process.env` at runtime; reading it here keeps no-process-env clean.
  const secret = (generatedEnv as Readonly<Record<string, string | undefined>>).RESEND_WEBHOOK_SECRET;
  // Not configured: refuse (Resend retries), and say nothing about why.
  if (!secret) return new Response('Unavailable', { status: 503 });
  // A declared size over the cap is refused before reading; the body is then
  // read with the same cap, so a missing or false Content-Length changes nothing.
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return new Response('Too large', { status: 413 });
  const body = await readCapped(request, MAX_BODY_BYTES);
  if (body === null) return new Response('Too large', { status: 413 });
  const svixId = request.headers.get('svix-id');
  if (!isSigned(secret, request.headers, body)) return new Response('Invalid signature', { status: 401 });

  let event: ResendEvent;
  try {
    event = JSON.parse(body) as ResendEvent;
  } catch {
    return new Response('Bad payload', { status: 400 });
  }
  const type = typeof event.type === 'string' ? event.type.slice(0, 64) : 'unknown';
  const messageId = typeof event.data?.email_id === 'string' ? event.data.email_id.slice(0, 128) : undefined;
  const bounceType = typeof event.data?.bounce?.type === 'string' ? event.data.bounce.type.slice(0, 32) : undefined;
  const tags = (event.data?.tags ?? {}) as Record<string, unknown>;
  const tag = (name: string) => (typeof tags[name] === 'string' ? (tags[name] as string).slice(0, 64) : undefined);

  await ctx.runMutation(internal.resendWebhook.recordEvent, {
    svixId: (svixId ?? '').slice(0, 128),
    type,
    messageId,
    bounceType,
    unsubscribeClick: type === 'email.clicked' && isUnsubscribeLink(event.data?.click?.link),
    editionTag: tag('edition_id'),
    tokenTag: tag('token_id'),
    streamTag: tag('stream'),
  });
  return new Response('OK', { status: 200 });
});

/**
 * Internal: apply one verified webhook event, once per `svix-id`. Each
 * delivery keeps the first time it was opened, clicked, bounced or
 * complained about, so per-edition counts are unique recipients. An event
 * whose delivery is not recorded yet is parked (`parked: true`).
 */
export const recordEvent = internalMutation({
  args: {
    svixId: v.string(),
    type: v.string(),
    messageId: v.optional(v.string()),
    bounceType: v.optional(v.string()),
    unsubscribeClick: v.optional(v.boolean()),
    editionTag: v.optional(v.string()),
    tokenTag: v.optional(v.string()),
    streamTag: v.optional(v.string()),
  },
  handler: async (ctx, { svixId, type, messageId, bounceType, unsubscribeClick, editionTag, tokenTag, streamTag }) => {
    const seen = await ctx.db
      .query('newsletterWebhookEvents')
      .withIndex('by_svixId', (q) => q.eq('svixId', svixId))
      .first();
    if (seen) return { status: 'duplicate' as const };
    const now = Date.now();
    const tracked = messageId !== undefined && TRACKED_TYPES.includes(type);
    let delivery = tracked
      ? await ctx.db
          .query('newsletterUnsubscribeTokens')
          .withIndex('by_resendMessageId', (q) => q.eq('resendMessageId', messageId))
          .first()
      : null;
    // Ours (an edition send: plain ones also carry the token) can still match
    // once its delivery is recorded; untagged mail (transactional) never will.
    const campaignTagged = Boolean(editionTag);
    // A replayed send (409) records no message id: join by its tags instead,
    // only when the token really belongs to that edition, and keep the id.
    // A reminder whose id was not recorded (the event came first, or recording
    // failed) joins the same way: its token row exists before the send.
    const reminder = streamTag === JOB_SEARCH_STREAM_TAG;
    if (tracked && !delivery && tokenTag && (editionTag || reminder)) {
      const tokenId = ctx.db.normalizeId('newsletterUnsubscribeTokens', tokenTag);
      const byTag = tokenId ? await ctx.db.get(tokenId) : null;
      const owns = editionTag ? byTag?.editionId === editionTag : byTag?.scope === 'jobSearch';
      if (byTag && owns && byTag.resendMessageId === undefined) {
        await ctx.db.patch(byTag._id, { resendMessageId: messageId });
        delivery = { ...byTag, resendMessageId: messageId };
      }
    }
    await ctx.db.insert('newsletterWebhookEvents', {
      svixId,
      type,
      resendMessageId: messageId,
      receivedAt: now,
      ...(bounceType ? { bounceType } : {}),
      ...(unsubscribeClick ? { unsubscribeClick: true } : {}),
      // Only a campaign email (it carries our tags) can match later, once its
      // delivery is recorded; anything else (transactional mail) is just noted.
      ...(tracked && !delivery && campaignTagged ? { parked: true } : {}),
    });
    if (!tracked) return { status: 'ignored' as const };
    if (!delivery) return { status: campaignTagged ? ('parked' as const) : ('unmatched' as const) };
    await applyDeliveryEvent(ctx, delivery, { type, bounceType, unsubscribeClick }, now);
    return { status: 'applied' as const };
  },
});

/** Internal: the next batch of parked events for a delivery (`applyParkedEvents` continues here). */
export const drainParked = internalMutation({
  args: { tokenId: v.id('newsletterUnsubscribeTokens') },
  handler: async (ctx, { tokenId }) => {
    const delivery = await ctx.db.get(tokenId);
    return delivery ? applyParkedEvents(ctx, delivery) : 0;
  },
});

const WEBHOOK_EVENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_BATCH = 500;

/** Internal (daily cron): drop dedupe keys and parked events older than 30 days. */
export const pruneEvents = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db
      .query('newsletterWebhookEvents')
      .withIndex('by_receivedAt', (q) => q.lt('receivedAt', Date.now() - WEBHOOK_EVENT_TTL_MS))
      .take(PRUNE_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === PRUNE_BATCH) await ctx.scheduler.runAfter(0, internal.resendWebhook.pruneEvents, {});
    return { deleted: old.length };
  },
});
