import { internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { v, ConvexError } from 'convex/values';
import { normalizeEmail } from './lib/utils';
import { liftJobSearchSuppression } from './lib/jobSearchOptOut';
import { validateEmail } from './lib/emailValidation';
import { requireAdmin } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { toNewsletterLocale } from './lib/newsletterConfirmationEmail';
import { DEFAULT_LOCALE } from '../src/i18n/locales';
import { getAuthUserId } from './auth';
import { MARKETING_CONSENT_VERSION, type SubscriptionSource } from './lib/marketingConsent';
import {
  cancelPendingConfirmations,
  hasMarketingConsent,
  isPureFormRequest,
  pendingPurgeEnabled,
  legacyConsentValidator,
  segmentFields,
} from './lib/newsletterAudience';
import { MARKETING_CONSENT_VERSION as DIAGNOSTIC_MARKETING_CONSENT_VERSION } from '../src/lib/career-diagnostic/copy';

/**
 * A confirmed opt-in proves the mailbox works: it drops a permanent-bounce
 * suppression (convex/resendWebhook.ts), here and on job-search reminders to
 * that address (`liftJobSearchSuppression`). A complaint (or Resend's own
 * suppression) is never cleared this way: only an admin's `liftSuppression`.
 */
function clearBounce(
  row: { deliverySuppressedReason?: string; deliverySuppressedAt?: number } | null | undefined,
  /** For a confirmation link: when it was minted. Only a link sent after the bounce proves the mailbox works now. */
  provenAt?: number,
) {
  if (row?.deliverySuppressedReason !== 'bounced') return {};
  if (provenAt !== undefined && row.deliverySuppressedAt !== undefined && provenAt <= row.deliverySuppressedAt) {
    return {};
  }
  return { deliverySuppressedAt: undefined, deliverySuppressedReason: undefined };
}

const CONFIRM_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
/**
 * Expired confirmation tokens are kept this long, then deleted; a `pending`
 * row left with no token at all is the request nobody confirmed, and goes too.
 */
const CONFIRM_TOKEN_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 500;
const PENDING_SWEEP_PAGE_SIZE = 200;
/** One confirmation email per address per day, whatever the form is sent. */
const CONFIRM_RESEND_INTERVAL_MS = 24 * 60 * 60 * 1000;

type SubscribeResult = { success: true; alreadySubscribed: boolean; pendingConfirmation: boolean };

/**
 * Double opt-in request for an address nobody has verified: a subscriber with
 * valid marketing consent is left as is, and at most one confirmation is
 * mailed per address per 24 h. A new address becomes `pending`
 * with the consent proof. Any other row keeps its status until the link in the
 * mailbox is clicked: an unsubscribed address stays unsubscribed (so job-search
 * reminders stay off) and an active row without valid consent (added by an
 * admin, in bulk, or legacy) stays active; the request rides on the token.
 */
async function requestConfirmation(
  ctx: MutationCtx,
  args: {
    email: string;
    locale?: string;
    source: SubscriptionSource;
    consentVersion: string;
    /** The diagnostic asking for it: its name may greet the subscriber once confirmed. */
    diagnosticLeadId?: Id<'careerDiagnosticLeads'>;
  },
): Promise<void> {
  const { email, source, consentVersion } = args;
  const existing = await subscriberByEmail(ctx, email);
  if (existing && hasMarketingConsent(existing)) return;

  const now = Date.now();
  const lastToken = await ctx.db
    .query('newsletterConfirmTokens')
    .withIndex('by_email', (q) => q.eq('email', email))
    .order('desc')
    .first();
  if (lastToken && now - lastToken.createdAt < CONFIRM_RESEND_INTERVAL_MS) return;

  const locale = toNewsletterLocale(args.locale);
  const consent = { source, consentVersion };
  if (!existing) {
    await ctx.db.insert('newsletterSubscribers', {
      email,
      subscribedAt: now,
      status: 'pending',
      locale,
      ...consent,
      ...(await segmentFields(ctx, email)),
    });
  } else if (existing.status === 'pending') {
    await ctx.db.patch(existing._id, { locale, ...consent, ...(await segmentFields(ctx, email)) });
  } else if (existing.status === 'unsubscribed' && existing.unsubscribedAt === undefined) {
    // Unsubscribed before `unsubscribedAt` existed: now is an upper bound, so
    // older (pre-deploy) tokens are refused and the one minted below is not.
    await ctx.db.patch(existing._id, { unsubscribedAt: now });
  }

  const token = crypto.randomUUID();
  await ctx.db.insert('newsletterConfirmTokens', {
    email,
    token,
    locale,
    ...consent,
    ...(args.diagnosticLeadId ? { diagnosticLeadId: args.diagnosticLeadId } : {}),
    createdAt: now,
    expiresAt: now + CONFIRM_TOKEN_TTL_MS,
    used: false,
  });
  await ctx.scheduler.runAfter(0, internal.newsletterConfirmation.sendConfirmation, { email, token, locale });
}

type SubscriberRow = Doc<'newsletterSubscribers'>;

function subscriberByEmail(ctx: Pick<MutationCtx, 'db'>, email: string): Promise<SubscriberRow | null> {
  return ctx.db
    .query('newsletterSubscribers')
    .withIndex('by_email', (q) => q.eq('email', email))
    .first();
}

/**
 * Make `email` an active subscriber with the consent record `consent`
 * (overwriting the fields it names), stamping `confirmedAt` and the
 * diagnostic segment. Every activation path ends here; each decides first
 * whether the row may be activated.
 */
async function activateSubscriber(
  ctx: MutationCtx,
  email: string,
  existing: SubscriberRow | null,
  {
    dropBounce = false,
    bounceProvenAt,
    ...consent
  }: Partial<Pick<SubscriberRow, 'locale' | 'source' | 'consentVersion' | 'diagnosticLeadId'>> & {
    /** Also lift a permanent-bounce suppression (`clearBounce`); complaints stay. */
    dropBounce?: boolean;
    /** With `dropBounce`, from a confirmation link: when it was minted (an older link proves nothing). */
    bounceProvenAt?: number;
  },
): Promise<void> {
  const now = Date.now();
  const row = {
    status: 'active' as const,
    confirmedAt: now,
    ...consent,
    ...(await segmentFields(ctx, email)),
    ...(dropBounce ? clearBounce(existing, bounceProvenAt) : {}),
  };
  if (existing) await ctx.db.patch(existing._id, row);
  else await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: now, ...row });
}

/**
 * An operator adds the address: active at once, recorded as
 * `source: 'admin'`, never as the person's own consent. An active row is left
 * alone; without a locale the row keeps its own.
 */
async function activateByAdmin(
  ctx: MutationCtx,
  email: string,
  locale?: string,
): Promise<'activated' | 'alreadyActive'> {
  const existing = await subscriberByEmail(ctx, email);
  if (existing?.status === 'active') return 'alreadyActive';
  await activateSubscriber(ctx, email, existing, {
    source: 'admin',
    consentVersion: undefined,
    ...(locale !== undefined && { locale: toNewsletterLocale(locale) }),
  });
  return 'activated';
}

/**
 * Unsubscribe `email` and delete its outstanding confirmation tokens, so a
 * link mailed earlier cannot reactivate it. Returns whether an active or
 * pending row changed. The reader's tokenized path
 * (`newsletterEditions.validateAndUnsubscribe`) writes the same.
 */
async function unsubscribeEmail(ctx: MutationCtx, email: string): Promise<boolean> {
  const subscriber = await subscriberByEmail(ctx, email);
  const changed = subscriber !== null && subscriber.status !== 'unsubscribed';
  if (changed) await ctx.db.patch(subscriber._id, { status: 'unsubscribed', unsubscribedAt: Date.now() });
  await cancelPendingConfirmations(ctx, email);
  return changed;
}

/**
 * Subscribe an email to the Career Drop newsletter (double opt-in).
 *
 * Not callable anonymously from a browser: either the Next.js server bridge
 * (`/api/newsletter/subscribe`, `/api/send-resource`, both IP rate limited)
 * presents the bridge secret, or the caller is an authenticated admin.
 *
 * - Bridge (footer form, and a resource download whose visitor ticked the
 *   newsletter box): the row becomes `pending` and a confirmation email is
 *   sent; nothing is delivered until `confirmSubscription` runs. This also
 *   covers re-subscribing after an unsubscribe, so a third party cannot
 *   subscribe or reactivate someone else's address.
 * - Admin: explicit action by a trusted operator, activates immediately and
 *   is recorded as `source: 'admin'`, never as the person's own consent.
 *
 * Every write records `source` and `consentVersion` as proof of consent.
 *
 * The bridge always answers "pending confirmation", whether the address is
 * new, pending or already active, so the public form cannot be used to learn
 * who is subscribed; and it mails one confirmation per address per 24 h, so it
 * cannot be used to flood someone's inbox.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- first statement branches: requireBridgeSecret for the bridge, requireAdmin otherwise
export const subscribe = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    email: v.string(),
    locale: v.optional(v.string()),
    /** Which public form the bridge is relaying; ignored for admins. */
    source: v.optional(v.union(v.literal('footer'), v.literal('resource'))),
  },
  handler: async (ctx, { bridgeSecret, email, locale, source }): Promise<SubscribeResult> => {
    const viaBridge = bridgeSecret !== undefined;
    if (viaBridge) requireBridgeSecret(bridgeSecret);
    else await requireAdmin(ctx);
    const normalizedEmail = normalizeEmail(email);

    const result = validateEmail(normalizedEmail);
    if (!result.ok) {
      throw new ConvexError({ code: 'EMAIL_REJECTED', reason: result.code });
    }

    if (viaBridge) {
      await requestConfirmation(ctx, {
        email: normalizedEmail,
        locale,
        source: source ?? 'footer',
        consentVersion: MARKETING_CONSENT_VERSION,
      });
      return { success: true, alreadySubscribed: false, pendingConfirmation: true };
    }

    if ((await activateByAdmin(ctx, normalizedEmail, locale ?? DEFAULT_LOCALE)) === 'alreadyActive') {
      return { success: true, alreadySubscribed: true, pendingConfirmation: false };
    }
    return { success: true, alreadySubscribed: false, pendingConfirmation: false };
  },
});

/**
 * Career diagnostic opt-in box, scheduled by `careerDiagnosticLeads.submit`
 * only when the lead ticked it. The address is not verified, so it takes the
 * same double opt-in as the public forms, with the diagnostic wording's own
 * consent version.
 */
export const subscribeFromDiagnostic = internalMutation({
  args: { email: v.string(), locale: v.optional(v.string()) },
  handler: async (ctx, { email, locale }) => {
    const normalizedEmail = normalizeEmail(email);
    if (!validateEmail(normalizedEmail).ok) return;
    // Scheduled right after the submit: the newest opted-in lead is the one asking.
    const leads = await ctx.db
      .query('careerDiagnosticLeads')
      .withIndex('by_email', (q) => q.eq('email', normalizedEmail))
      .order('desc')
      .take(5);
    const lead = leads.find((row) => row.marketingOptIn === true);
    await requestConfirmation(ctx, {
      email: normalizedEmail,
      locale,
      source: 'diagnostic',
      consentVersion: DIAGNOSTIC_MARKETING_CONSENT_VERSION,
      ...(lead ? { diagnosticLeadId: lead._id } : {}),
    });
  },
});

/**
 * Signup checkbox: the signed-in user subscribes their own account email.
 *
 * Only the session's own address, and only once it is verified (a password
 * account that passed the email code, or a Google or LinkedIn account with a
 * verified address), so it activates
 * at once without the confirmation email. A subscription with valid consent
 * keeps its original consent record; an earlier unsubscribe, or an active row
 * without valid consent, is overridden, because ticking the box is a fresh
 * consent.
 */
export const subscribeSelf = mutation({
  args: { locale: v.optional(v.string()) },
  handler: async (ctx, { locale }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');
    const user = await ctx.db.get(userId);
    if (!user?.email) throw new ConvexError({ code: 'EMAIL_NOT_VERIFIED' });

    const accounts = await ctx.db
      .query('authAccounts')
      .withIndex('userIdAndProvider', (q) => q.eq('userId', userId))
      .collect();
    // Convex Auth stamps `emailVerified` on an account once its address is proven
    // (password OTP, LinkedIn's verified claim); Google accounts are trusted as is.
    const verified = accounts.some((a) => a.provider === 'google' || Boolean(a.emailVerified));
    if (!verified) throw new ConvexError({ code: 'EMAIL_NOT_VERIFIED' });

    const email = normalizeEmail(user.email);
    const existing = await subscriberByEmail(ctx, email);
    if (existing && hasMarketingConsent(existing)) return { success: true as const, alreadySubscribed: true };

    await activateSubscriber(ctx, email, existing, {
      locale: toNewsletterLocale(locale),
      source: 'signup',
      consentVersion: MARKETING_CONSENT_VERSION,
      // Renewed consent from a verified account: a bounce suppression is stale.
      dropBounce: true,
    });
    // The same renewed consent lifts a reminders bounce of this address (never a complaint).
    await liftJobSearchSuppression(ctx, email, { onlyBouncedBefore: Date.now() });
    return { success: true as const, alreadySubscribed: false };
  },
});

/**
 * Public: complete the double opt-in. Token-gated (single use, 48h), so it is
 * safe to call from the confirmation page without the bridge.
 */

export const confirmSubscription = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (token.length > 200) return { success: false as const, errorCode: 'invalidToken' as const };
    const record = await ctx.db
      .query('newsletterConfirmTokens')
      .withIndex('by_token', (q) => q.eq('token', token))
      .first();
    if (!record) return { success: false as const, errorCode: 'invalidToken' as const };
    if (record.used) return { success: false as const, errorCode: 'alreadyUsed' as const };
    if (record.expiresAt < Date.now()) return { success: false as const, errorCode: 'expired' as const };

    await ctx.db.patch(record._id, { used: true });

    const subscriber = await subscriberByEmail(ctx, record.email);
    // Unsubscribing deletes the outstanding tokens and records `unsubscribedAt`,
    // so only a token requested after the unsubscribe reactivates the address,
    // with the consent the request carried; a token older than the unsubscribe
    // (or any token, for a row unsubscribed before that time was recorded)
    // never does. A row with valid consent keeps its record.
    if (
      subscriber?.status === 'unsubscribed' &&
      (subscriber.unsubscribedAt === undefined || record.createdAt < subscriber.unsubscribedAt)
    ) {
      return { success: false as const, errorCode: 'invalidToken' as const };
    }
    if (subscriber && hasMarketingConsent(subscriber)) {
      // The link was opened from that mailbox: it receives mail again, if the
      // link itself was sent after the bounce (an older link proves nothing).
      const cleared = clearBounce(subscriber, record.createdAt);
      if (Object.keys(cleared).length) await ctx.db.patch(subscriber._id, cleared);
    } else {
      await activateSubscriber(ctx, record.email, subscriber, {
        locale: record.locale,
        ...(record.source ? { source: record.source } : {}),
        consentVersion: record.consentVersion ?? MARKETING_CONSENT_VERSION,
        // The diagnostic that created this subscription, so `{nombre}` names it and no later one.
        ...(record.diagnosticLeadId ? { diagnosticLeadId: record.diagnosticLeadId } : {}),
        // A confirmed opt-in proves the mailbox works, if the link postdates the bounce.
        dropBounce: true,
        bounceProvenAt: record.createdAt,
      });
    }
    // The same proof lifts a reminders bounce recorded before the link (a complaint stays).
    await liftJobSearchSuppression(ctx, record.email, { onlyBouncedBefore: record.createdAt });
    return { success: true as const, email: record.email };
  },
});

/**
 * Daily cron: delete confirmation tokens expired more than
 * `CONFIRM_TOKEN_GRACE_MS` ago, in bounded batches that chain until the
 * backlog is drained, then sweep the unconfirmed `pending` rows.
 */
export const cleanupExpiredConfirmTokens = internalMutation({
  args: {},
  handler: async (ctx) => {
    const expired = await ctx.db
      .query('newsletterConfirmTokens')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', Date.now() - CONFIRM_TOKEN_GRACE_MS))
      .take(CLEANUP_BATCH_SIZE);
    for (const row of expired) await ctx.db.delete(row._id);
    if (expired.length === CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.newsletter.cleanupExpiredConfirmTokens, {});
    } else {
      await ctx.scheduler.runAfter(0, internal.newsletter.purgeUnconfirmedSubscribers, {});
    }
    return { deleted: expired.length };
  },
});

/**
 * A `pending` row whose last confirmation token is gone (expired more than
 * the grace period ago, see above) is a request nobody confirmed. A pure form
 * request (`isPureFormRequest`) is deleted; a row with any trace of an earlier
 * subscription went pending under the old flow and goes back to
 * `unsubscribed`, which keeps job-search reminders off.
 *
 * Report-only until an admin sets the `newsletter.pendingPurgeEnabled`
 * setting to `true`: each run logs the counts it would delete and revert (no
 * addresses). Check that report (the nightly log, or by hand with
 * `bunx convex run newsletter:purgeUnconfirmedSubscribers '{"dryRun":true}'`)
 * before enabling it.
 */
export const purgeUnconfirmedSubscribers = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    dryRun: v.optional(v.boolean()),
    totals: v.optional(v.object({ deleted: v.number(), reverted: v.number() })),
  },
  handler: async (ctx, { cursor, dryRun: requested, totals = { deleted: 0, reverted: 0 } }) => {
    const dryRun = requested ?? !(await pendingPurgeEnabled(ctx));
    const cutoff = Date.now() - CONFIRM_TOKEN_TTL_MS - CONFIRM_TOKEN_GRACE_MS;
    const page = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_status', (q) => q.eq('status', 'pending'))
      .paginate({ cursor: cursor ?? null, numItems: PENDING_SWEEP_PAGE_SIZE });
    let deleted = 0;
    let reverted = 0;
    for (const row of page.page) {
      if (row._creationTime > cutoff || row.subscribedAt > cutoff) continue;
      const token = await ctx.db
        .query('newsletterConfirmTokens')
        .withIndex('by_email', (q) => q.eq('email', row.email))
        .first();
      if (token) continue;
      if (isPureFormRequest(row)) {
        if (!dryRun) await ctx.db.delete(row._id);
        deleted++;
      } else {
        if (!dryRun) await ctx.db.patch(row._id, { status: 'unsubscribed' });
        reverted++;
      }
    }
    const sum = { deleted: totals.deleted + deleted, reverted: totals.reverted + reverted };
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.newsletter.purgeUnconfirmedSubscribers, {
        cursor: page.continueCursor,
        dryRun,
        totals: sum,
      });
    } else {
      console.log(
        `newsletter.purgeUnconfirmedSubscribers ${dryRun ? 'dry run (would delete/revert)' : 'done'}: ` +
          `deleted ${sum.deleted}, reverted to unsubscribed ${sum.reverted}`,
      );
    }
    return { deleted, reverted, dryRun };
  },
});

export const unsubscribe = mutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    // Admin-only: the public path is the tokenized `validateAndUnsubscribe`.
    await requireAdmin(ctx);
    await unsubscribeEmail(ctx, normalizeEmail(email));
    return { success: true };
  },
});

export const listSubscribers = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const subscribers = await ctx.db.query('newsletterSubscribers').order('desc').collect();

    return subscribers;
  },
});

export const getStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    // Use by_status index to avoid full table scan
    const [active, unsubscribed, pending] = await Promise.all([
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_status', (q) => q.eq('status', 'active'))
        .collect(),
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_status', (q) => q.eq('status', 'unsubscribed'))
        .collect(),
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_status', (q) => q.eq('status', 'pending'))
        .collect(),
    ]);

    return {
      total: active.length + unsubscribed.length + pending.length,
      active: active.length,
      unsubscribed: unsubscribed.length,
      pending: pending.length,
    };
  },
});

/**
 * Admin batch: each address as the admin branch of `subscribe` (without a
 * locale) or as `unsubscribe`. `success` counts the rows that changed.
 */
export const bulkSubscribe = mutation({
  args: {
    emails: v.array(v.string()),
    action: v.union(v.literal('subscribe'), v.literal('unsubscribe')),
  },
  handler: async (ctx, { emails, action }) => {
    await requireAdmin(ctx);

    const results = { success: 0, skipped: 0 };

    for (const email of emails) {
      const normalizedEmail = normalizeEmail(email);
      const changed =
        action === 'subscribe'
          ? validateEmail(normalizedEmail).ok && (await activateByAdmin(ctx, normalizedEmail)) === 'activated'
          : await unsubscribeEmail(ctx, normalizedEmail);
      if (changed) results.success++;
      else results.skipped++;
    }

    return results;
  },
});

/**
 * Operator-only (`bunx convex run`): record the manual consent review of rows
 * written before consent was recorded. Rows that carry their own consent
 * record are never touched. Bounded per call.
 */
export const markLegacyConsent = internalMutation({
  args: {
    entries: v.array(v.object({ email: v.string(), verdict: legacyConsentValidator })),
  },
  handler: async (ctx, { entries }) => {
    if (entries.length > 500) throw new ConvexError({ code: 'TOO_MANY_ENTRIES' });
    const result = { marked: 0, hasRecordedConsent: 0, notFound: 0 };
    for (const { email, verdict } of entries) {
      const subscriber = await ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', normalizeEmail(email)))
        .first();
      if (!subscriber) result.notFound += 1;
      else if (subscriber.source !== undefined) result.hasRecordedConsent += 1;
      else {
        await ctx.db.patch(subscriber._id, { legacyConsent: verdict });
        result.marked += 1;
      }
    }
    return result;
  },
});
