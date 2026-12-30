'use node';

import { createHash } from 'node:crypto';
import { env as generatedEnv, internalAction } from './_generated/server';
import { internal } from './_generated/api';
import { v } from 'convex/values';
import { Resend } from 'resend';
import { EMAIL_COLORS, EMAIL_FONTS } from '../src/emails/constants';
import { escapeHtml } from './lib/html';
import { appUrl, unsubscribeLinks } from './lib/jobSearchEmailGate';
import { NEWSLETTER_FROM_EMAIL } from './lib/newsletterConfirmationEmail';
import { describeError } from './lib/logSafe';
import { plainContentValidator, renderPlainEmail } from './lib/plainEmail';

// Edition type matching the schema
interface NewsletterEdition {
  editionNumber: number;
  title: string;
  previewText: string;
  tipOfTheWeek: {
    title: string;
    content: string;
  };
  featuredResource: {
    title: string;
    description: string;
    url: string;
    type: 'template' | 'guide' | 'tool';
  };
  motivationalQuote: {
    quote: string;
    author: string;
  };
  communityHighlight?: {
    content: string;
  };
  ctaSection?: {
    title: string;
    buttonText: string;
    url: string;
  };
}

/** What the resource's link does, by type. Mirrored in `admin.newsletter.preview.viewResource` (es). */
const RESOURCE_ACTION: Record<NewsletterEdition['featuredResource']['type'], string> = {
  template: 'Descargar la plantilla',
  guide: 'Leer la guía',
  tool: 'Abrir la herramienta',
};

/**
 * Render newsletter HTML (inline since we can't import React Email in Convex node action easily)
 * This generates email-client-safe HTML matching the design system.
 */
function renderNewsletterHtml(edition: NewsletterEdition, unsubscribeUrl: string, homeUrl: string): string {
  // Email clients have no base URL: an app-relative link ('/es/precios') gets the app
  // origin and a protocol-relative one ('//cdn.example.com/x.pdf') https. Editions
  // store text and URLs as typed, so everything is escaped here, exactly once.
  const editionHref = (url: string) => {
    if (url.startsWith('//')) return escapeHtml(`https:${url}`);
    return escapeHtml(url.startsWith('/') ? `${homeUrl}${url}` : url);
  };

  // One filled button per email: with a closing button of its own, the edition's resource is a plain link.
  const resourceHref = editionHref(edition.featuredResource.url);
  const resourceLabel = RESOURCE_ACTION[edition.featuredResource.type];
  const resourceAction = edition.ctaSection
    ? `<p style="font-size: 15px; margin: 0;"><a href="${resourceHref}" style="color: ${EMAIL_COLORS.accentText}; text-decoration: underline;">${resourceLabel}</a></p>`
    : `<table role="presentation" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
                      <tr>
                        <td style="background-color: ${EMAIL_COLORS.accent}; border-radius: 8px;">
                          <a href="${resourceHref}" style="display: inline-block; padding: 14px 28px; font-size: 16px; font-weight: 700; font-family: ${EMAIL_FONTS.body}; color: ${EMAIL_COLORS.accentForeground}; text-decoration: none;">
                            ${resourceLabel}
                          </a>
                        </td>
                      </tr>
                    </table>`;

  const communitySection = edition.communityHighlight
    ? `
    <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin-bottom: 16px;">
      <tr>
        <td style="background-color: ${EMAIL_COLORS.card}; border-radius: 24px; padding: 32px;">
          <p style="font-size: 18px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0 0 16px 0;">
            Destacado de la comunidad
          </p>
          <p style="font-size: 15px; line-height: 1.7; color: ${EMAIL_COLORS.text}; margin: 0;">
            ${escapeHtml(edition.communityHighlight.content)}
          </p>
        </td>
      </tr>
    </table>
  `
    : '';

  const ctaSection = edition.ctaSection
    ? `
    <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin-bottom: 16px;">
      <tr>
        <td style="background-color: ${EMAIL_COLORS.card}; border-radius: 24px; padding: 32px; text-align: center;">
          <p style="font-size: 18px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0 0 16px 0;">
            ${escapeHtml(edition.ctaSection.title)}
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
            <tr>
              <td style="background-color: ${EMAIL_COLORS.accent}; border-radius: 8px;">
                <a href="${editionHref(edition.ctaSection.url)}" style="display: inline-block; padding: 14px 28px; font-size: 16px; font-weight: 700; font-family: ${EMAIL_FONTS.body}; color: ${EMAIL_COLORS.accentForeground}; text-decoration: none;">
                  ${escapeHtml(edition.ctaSection.buttonText)}
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  `
    : '';

  return `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Career Drop #${edition.editionNumber}</title>
</head>
<body style="background-color: ${EMAIL_COLORS.background}; margin: 0; padding: 0; font-family: ${EMAIL_FONTS.body};">
  <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="background-color: ${EMAIL_COLORS.background};">
    <tr>
      <td align="center" style="padding: 40px 20px;">
        <table role="presentation" cellspacing="0" cellpadding="0" width="600" style="max-width: 600px;">

          <!-- Header -->
          <tr>
            <td style="text-align: center; padding-bottom: 32px;">
              <p style="font-size: 28px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0;">TŌPTĒCH</p>
            </td>
          </tr>

          <!-- Edition number and title -->
          <tr>
            <td style="text-align: center; padding-bottom: 24px;">
              <p style="font-size: 14px; color: ${EMAIL_COLORS.muted}; margin: 0;">
                Career Drop #${edition.editionNumber}
              </p>
              <p style="font-size: 20px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 4px 0 0 0;">
                ${escapeHtml(edition.title)}
              </p>
            </td>
          </tr>

          <!-- Tip de la semana -->
          <tr>
            <td>
              <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin-bottom: 16px;">
                <tr>
                  <td style="background-color: ${EMAIL_COLORS.card}; border-radius: 24px; padding: 32px;">
                    <p style="font-size: 18px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0 0 16px 0;">
                      Tip de la semana
                    </p>
                    <p style="font-size: 16px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.accentText}; margin: 0 0 12px 0;">
                      ${escapeHtml(edition.tipOfTheWeek.title)}
                    </p>
                    <p style="font-size: 15px; line-height: 1.7; color: ${EMAIL_COLORS.text}; margin: 0;">
                      ${escapeHtml(edition.tipOfTheWeek.content)}
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Recurso destacado -->
          <tr>
            <td>
              <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin-bottom: 16px;">
                <tr>
                  <td style="background-color: ${EMAIL_COLORS.card}; border-radius: 24px; padding: 32px;">
                    <p style="font-size: 18px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0 0 16px 0;">
                      Recurso destacado
                    </p>
                    <p style="font-size: 18px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0 0 8px 0;">
                      ${escapeHtml(edition.featuredResource.title)}
                    </p>
                    <p style="font-size: 15px; line-height: 1.6; color: ${EMAIL_COLORS.muted}; margin: 0 0 20px 0;">
                      ${escapeHtml(edition.featuredResource.description)}
                    </p>
                    ${resourceAction}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Frase motivadora -->
          <tr>
            <td>
              <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin-bottom: 16px;">
                <tr>
                  <td style="background-color: ${EMAIL_COLORS.card}; border-radius: 24px; padding: 32px;">
                    <p style="font-size: 18px; font-weight: 700; font-family: ${EMAIL_FONTS.heading}; color: ${EMAIL_COLORS.text}; margin: 0 0 16px 0;">
                      Frase motivadora
                    </p>
                    <p style="font-size: 20px; font-weight: 500; font-family: ${EMAIL_FONTS.heading}; font-style: italic; color: ${EMAIL_COLORS.text}; line-height: 1.5; margin: 0 0 16px 0;">
                      "${escapeHtml(edition.motivationalQuote.quote)}"
                    </p>
                    <p style="font-size: 14px; font-weight: 700; color: ${EMAIL_COLORS.muted}; margin: 0;">
                      ${escapeHtml(edition.motivationalQuote.author)}
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          ${communitySection}
          ${ctaSection}

          <!-- Footer -->
          <tr>
            <td style="text-align: center; padding-top: 32px;">
              <hr style="border: none; border-top: 1px solid ${EMAIL_COLORS.border}; margin: 0 0 24px 0;">
              <p style="font-size: 14px; color: ${EMAIL_COLORS.muted}; margin: 0 0 8px 0;">
                ¿Te ha gustado? Comparte Career Drop con alguien que lo necesite.
              </p>
              <p style="font-size: 12px; color: ${EMAIL_COLORS.muted}; margin: 0 0 16px 0;">
                Recibes este email porque te suscribiste a Career Drop de TŌPTĒCH.<br>
                <a href="${escapeHtml(unsubscribeUrl)}" style="color: ${EMAIL_COLORS.muted}; text-decoration: underline;">Darme de baja</a>
              </p>
              <p style="font-size: 14px; color: ${EMAIL_COLORS.muted}; margin: 0;">
                Un saludo,<br>El equipo de TŌPTĒCH
              </p>
              <p style="font-size: 14px; margin: 16px 0 0 0;">
                <a href="${escapeHtml(homeUrl)}" style="color: ${EMAIL_COLORS.accentText}; text-decoration: none;">toptech.es</a>
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

type OutgoingEmail = {
  tags?: Array<{ name: string; value: string }>;
  from: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  headers: Record<string, string>;
};

type BatchResult = {
  successCount: number;
  errorCount: number;
  delivered: string[];
  skipped: Array<{ email: string; reason: string }>;
  /** Resend's email id per delivered address, for the webhook to join opens and clicks. */
  messageIds: Array<{ email: string; id: string }>;
};

const RESEND_BATCH_SIZE = 100;

/**
 * Send prepared emails in Resend batches of 100. With an idempotency key
 * prefix (real sends), each chunk carries `<prefix>-<hash of the content and
 * its tokens>` and is sent in permissive mode: addresses Resend refuses one by
 * one come back as `skipped`; a whole-batch error counts every address as an
 * error, so the caller marks the send failed and a retry resends that chunk.
 */
async function sendInBatches(
  recipients: Array<{ email: string; unsubscribeToken: string }>,
  build: (recipient: { email: string; unsubscribeToken: string }, baseUrl: string) => OutgoingEmail,
  contentHash: string,
  idempotencyKeyPrefix: string | undefined,
): Promise<BatchResult> {
  if (!runtimeEnv().RESEND_API_KEY) throw new Error('RESEND_API_KEY not configured');
  const resend = new Resend(runtimeEnv().RESEND_API_KEY);
  const baseUrl = appUrl();
  let errorCount = 0;
  const delivered: string[] = [];
  const skipped: Array<{ email: string; reason: string }> = [];
  const messageIds: Array<{ email: string; id: string }> = [];

  for (let i = 0; i < recipients.length; i += RESEND_BATCH_SIZE) {
    const batch = recipients.slice(i, i + RESEND_BATCH_SIZE);
    const emails = batch.map((recipient) => build(recipient, baseUrl));

    const idempotencyKey = idempotencyKeyPrefix
      ? `${idempotencyKeyPrefix}-${createHash('sha256')
          .update(contentHash)
          .update(batch.map((r) => r.unsubscribeToken).join(','))
          .digest('hex')
          .slice(0, 32)}`
      : undefined;
    try {
      // Real sends are permissive: Resend sends the valid emails and lists the
      // ones it refused, so one bad address does not block its whole batch.
      const result = await resend.batch.send(
        emails,
        idempotencyKey ? { idempotencyKey, batchValidation: 'permissive' } : undefined,
      );
      if (result.error) {
        // A whole-batch error is about the request or the sender (Resend also
        // names an unverified domain or a test-only key validation_error);
        // permissive mode reports bad addresses one by one below. So the
        // edition is marked failed and `sendNow` retries it; nobody is skipped.
        console.error('Batch send error:', describeError(result.error));
        errorCount += batch.length;
      } else {
        const data = result.data as {
          data?: Array<{ id?: string }>;
          errors?: Array<{ index: number; message: string }>;
        } | null;
        const refused = new Map((data?.errors ?? []).map((e) => [e.index, e.message] as const));
        const accepted: string[] = [];
        batch.forEach(({ email }, index) => {
          const message = refused.get(index);
          if (message === undefined) accepted.push(email);
          else skipped.push({ email, reason: message.slice(0, 300) });
        });
        delivered.push(...accepted);
        // `data.data` lists one id per accepted email, in request order. Ids are
        // kept only when that mapping is unambiguous; a wrong join would credit
        // one person's opens (or bounces) to another.
        const ids = (data?.data ?? []).map((entry) => entry.id);
        if (ids.length === accepted.length && ids.every((id): id is string => typeof id === 'string' && id !== '')) {
          accepted.forEach((email, index) => messageIds.push({ email, id: ids[index] }));
        } else {
          console.warn(`Resend returned ${ids.length} ids for ${accepted.length} accepted emails; ids not stored`);
        }
      }
    } catch (err) {
      console.error('Exception sending batch:', describeError(err));
      errorCount += batch.length;
    }
  }

  return { successCount: delivered.length, errorCount, delivered, skipped, messageIds };
}

function listUnsubscribeHeaders(oneClick: string): Record<string, string> {
  return { 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

/**
 * Send newsletter batch via Resend.
 * Processes in chunks of 100 (Resend batch limit).
 */
export const sendBatch = internalAction({
  args: {
    edition: v.object({
      editionNumber: v.number(),
      title: v.string(),
      previewText: v.string(),
      tipOfTheWeek: v.object({
        title: v.string(),
        content: v.string(),
      }),
      featuredResource: v.object({
        title: v.string(),
        description: v.string(),
        url: v.string(),
        type: v.union(v.literal('template'), v.literal('guide'), v.literal('tool')),
      }),
      motivationalQuote: v.object({
        quote: v.string(),
        author: v.string(),
      }),
      communityHighlight: v.optional(
        v.object({
          content: v.string(),
        }),
      ),
      ctaSection: v.optional(
        v.object({
          title: v.string(),
          buttonText: v.string(),
          url: v.string(),
        }),
      ),
    }),
    recipients: v.array(
      v.object({
        email: v.string(),
        unsubscribeToken: v.string(),
      }),
    ),
    /**
     * Real sends: each chunk carries `<prefix>-<hash of its tokens>` as its
     * Resend idempotency key, so a retried identical chunk is not delivered
     * twice. The admin test send passes none (it repeats on purpose).
     */
    idempotencyKeyPrefix: v.optional(v.string()),
    /** Real sends: the `edition_id` tag on every email, for the webhook. */
    editionId: v.optional(v.id('newsletterEditions')),
  },
  handler: async (_, { edition, recipients, idempotencyKeyPrefix, editionId }) => {
    // Hashed into every idempotency key: an edition edited before a retry is a
    // new request for Resend, not a reuse of the old key with another body.
    const contentHash = createHash('sha256').update(JSON.stringify(edition)).digest('hex');
    return sendInBatches(
      recipients,
      ({ email, unsubscribeToken }, baseUrl) => {
        const unsubscribe = unsubscribeLinks(baseUrl, unsubscribeToken);
        return {
          from: NEWSLETTER_FROM_EMAIL,
          to: email,
          subject: `Career Drop #${edition.editionNumber}: ${edition.title}`,
          html: renderNewsletterHtml(edition, unsubscribe.page, baseUrl),
          headers: listUnsubscribeHeaders(unsubscribe.oneClick),
          ...(editionId ? { tags: [{ name: 'edition_id', value: editionId }] } : {}),
        };
      },
      contentHash,
      idempotencyKeyPrefix,
    );
  },
});

/** Pause between single sends: about 1 a second, leaving Resend headroom for transactional emails. */
export const DEFAULT_SEND_INTERVAL_MS = 1000;
/** Tries per recipient while Resend answers 429 (rate limit). */
const RATE_LIMIT_TRIES = 3;
/** Outcomes recorded per mutation during a plain page: a killed run leaves at most this many unrecorded. */
const RECORD_EVERY = 20;

function sendIntervalMs(): number {
  const configured = Number(runtimeEnv().RESEND_SEND_INTERVAL_MS);
  return Number.isFinite(configured) && configured >= 0 ? Math.min(configured, 5000) : DEFAULT_SEND_INTERVAL_MS;
}

/** The generated `env` is `process.env` at runtime; reading it here keeps no-process-env clean. */
function runtimeEnv(): Readonly<Record<string, string | undefined>> {
  return generatedEnv as Readonly<Record<string, string | undefined>>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Seconds Resend asks to wait (`retry-after`), capped at 10 s; 1 s when absent. */
function retryAfterMs(headers: Record<string, string> | null): number {
  const seconds = Number(headers?.['retry-after']);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 10) * 1000 : 1000;
}

type ResendError = { name: string; statusCode: number | null; message: string };

/**
 * What a Resend error means for one plain send. `recipient`: this address is
 * refused for good (a malformed or rejected recipient): it is skipped.
 * `wait`: rate limit or a concurrent request with the same key: wait and try
 * again. `stop`: anything about the request, the sender, the key or Resend
 * itself (401/403, `invalid_from_address`, a missing, invalid or restricted
 * API key, a quota, a validation error not about the recipient, 5xx): nobody
 * is skipped, and the send stops to be retried.
 */
export function classifyResendError(error: ResendError): 'recipient' | 'wait' | 'stop' {
  const { name, statusCode, message } = error;
  if (statusCode === 429 || name === 'rate_limit_exceeded' || name === 'concurrent_idempotent_requests') return 'wait';
  if (statusCode === 401 || statusCode === 403 || statusCode === null || statusCode >= 500) return 'stop';
  const aboutRecipient = /`to`|\bto\b field|recipient/i.test(message);
  const recipientCodes = ['validation_error', 'invalid_parameter', 'missing_required_field'];
  if ((statusCode === 400 || statusCode === 422) && recipientCodes.includes(name) && aboutRecipient) return 'recipient';
  return 'stop';
}

/**
 * Send a plain campaign edition (convex/lib/plainEmail.ts): one `emails.send`
 * per recipient, paced, each with its own idempotency key
 * (`campaign-<editionId>-<tokenId>`, given by the caller) that depends on
 * nothing but the delivery, and Resend tags `edition_id` / `token_id` so the
 * webhook can join an event to its delivery even without the message id. For
 * a real send (`editionId` and each `tokenId` given): just before each call,
 * `newsletterEditions.claimRecipientSend` rechecks the recipient (refused:
 * no send, no skip) and writes `attemptedAt`; outcomes are recorded every 20
 * sends. A retry after a lost answer reuses the key and the same
 * bytes, so Resend replays its first answer. A 409 `invalid_idempotent_request`
 * means Resend saw that key before with a different body; since our bytes are
 * frozen per delivery, that earlier request was accepted: recorded as
 * delivered and counted apart in the logs.
 * Errors are classified by `classifyResendError`: only a recipient-specific
 * refusal skips that address; anything else stops the run, skipping nobody.
 */
export const sendPlainBatch = internalAction({
  args: {
    plain: plainContentValidator,
    recipients: v.array(
      v.object({
        email: v.string(),
        unsubscribeToken: v.string(),
        firstName: v.optional(v.string()),
        /** Whether this recipient gets the edition's extra line (fixed on the delivery token). */
        showExtraLine: v.optional(v.boolean()),
        /** Real sends only; a test send has none (it repeats on purpose). */
        idempotencyKey: v.optional(v.string()),
        tokenId: v.optional(v.id('newsletterUnsubscribeTokens')),
        /** Diagnostic follow-up: the lease this run holds on the slot (checked by the per-send claim). */
        leaseOwner: v.optional(v.string()),
      }),
    ),
    /** Real sends: record attempts and outcomes on this edition's tokens. */
    editionId: v.optional(v.id('newsletterEditions')),
  },
  handler: async (ctx, { plain, recipients, editionId }) => {
    if (!runtimeEnv().RESEND_API_KEY) throw new Error('RESEND_API_KEY not configured');
    const resend = new Resend(runtimeEnv().RESEND_API_KEY);
    const baseUrl = appUrl();
    const interval = sendIntervalMs();
    const delivered: string[] = [];
    const skipped: Array<{ email: string; reason: string }> = [];
    const messageIds: Array<{ email: string; id: string }> = [];
    let errorCount = 0;
    let conflicts409 = 0;
    let notSent = 0;
    // Outcomes not yet written to the edition.
    let pending = {
      emails: [] as string[],
      skipped: [] as Array<{ email: string; reason: string }>,
      ids: [] as Array<{ email: string; id: string }>,
    };
    const flush = async () => {
      if (!editionId || (pending.emails.length === 0 && pending.skipped.length === 0)) return;
      await ctx.runMutation(internal.newsletterEditions.recordDeliveries, {
        editionId,
        emails: pending.emails,
        skipped: pending.skipped,
        messageIds: pending.ids,
      });
      pending = { emails: [], skipped: [], ids: [] };
    };

    for (let i = 0; i < recipients.length; i++) {
      const { email, unsubscribeToken, firstName, showExtraLine, idempotencyKey, tokenId, leaseOwner } = recipients[i];
      if (i > 0 && interval > 0) await sleep(interval);
      const unsubscribe = unsubscribeLinks(baseUrl, unsubscribeToken);
      const rendered = renderPlainEmail(
        plain,
        { firstName: firstName ?? '', unsubscribeUrl: unsubscribe.page, showExtraLine: showExtraLine ?? false },
        baseUrl,
      );
      const message = {
        from: rendered.from,
        to: email,
        replyTo: rendered.replyTo,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        headers: listUnsubscribeHeaders(unsubscribe.oneClick),
        ...(editionId && tokenId
          ? {
              tags: [
                { name: 'edition_id', value: editionId },
                { name: 'token_id', value: tokenId },
              ],
            }
          : {}),
      };
      let outcome: 'delivered' | 'refused' | 'notSent' | 'stop' = 'stop';
      for (let attempt = 1; attempt <= RATE_LIMIT_TRIES; attempt++) {
        if (editionId && tokenId) {
          // Atomic, before every provider call (a 429 retry included): still
          // eligible, still in the replay window, lease still held; `attemptedAt`
          // written. Refused: this recipient stops here, not skipped, same key later.
          const claim: { send: boolean } = await ctx.runMutation(internal.newsletterEditions.claimRecipientSend, {
            tokenId,
            ...(leaseOwner ? { leaseOwner } : {}),
          });
          if (!claim.send) {
            outcome = 'notSent';
            break;
          }
        }
        let result: Awaited<ReturnType<typeof resend.emails.send>>;
        try {
          result = await resend.emails.send(message, idempotencyKey ? { idempotencyKey } : undefined);
        } catch (err) {
          console.error('Plain send exception:', describeError(err));
          break;
        }
        if (!result.error) {
          delivered.push(email);
          pending.emails.push(email);
          if (result.data?.id) {
            messageIds.push({ email, id: result.data.id });
            pending.ids.push({ email, id: result.data.id });
          }
          outcome = 'delivered';
          break;
        }
        if (result.error.statusCode === 409 && result.error.name === 'invalid_idempotent_request') {
          // Resend: this key was already used with a different request body. Our
          // bytes are frozen per delivery, so the earlier request with this key
          // is one Resend accepted and we never recorded: count it delivered.
          delivered.push(email);
          pending.emails.push(email);
          conflicts409++;
          outcome = 'delivered';
          break;
        }
        const kind = classifyResendError(result.error);
        if (kind === 'wait') {
          if (attempt < RATE_LIMIT_TRIES) await sleep(retryAfterMs(result.headers));
          continue;
        }
        if (kind === 'recipient') {
          const refusal = { email, reason: result.error.message.slice(0, 300) };
          skipped.push(refusal);
          pending.skipped.push(refusal);
          outcome = 'refused';
          break;
        }
        console.error('Plain send stopped:', describeError(result.error));
        break;
      }
      if (outcome === 'notSent') {
        notSent++;
        continue;
      }
      if (outcome === 'stop') {
        errorCount += recipients.length - i;
        break;
      }
      if (pending.emails.length + pending.skipped.length >= RECORD_EVERY) await flush();
    }
    await flush();
    if (conflicts409 > 0) {
      console.warn(
        `${conflicts409} plain sends answered 409 invalid_idempotent_request (key used before): recorded as delivered`,
      );
    }
    if (notSent > 0)
      console.warn(`${notSent} plain sends not made: recipient no longer eligible or past the replay window`);
    return { successCount: delivered.length, errorCount, delivered, skipped, messageIds, recorded: Boolean(editionId) };
  },
});
