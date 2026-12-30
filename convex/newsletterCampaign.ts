import { ConvexError, v } from 'convex/values';
import { action, internalAction, internalMutation, internalQuery, mutation, query } from './_generated/server';
import type { GenericDatabaseReader } from 'convex/server';
import type { ActionCtx, MutationCtx, QueryCtx } from './_generated/server';
import type { DataModel, Doc, Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { requireAdmin } from './lib/authHelpers';
import { liftJobSearchSuppression } from './lib/jobSearchOptOut';
import {
  AUDIENCE_STEPS,
  LEGACY_SCAN_LIMIT,
  legacyRowsFor,
  subscriberForDelivery,
  diagnosticProfileFor,
  editionAudienceValidator,
  firstFailedStep,
  isProBuyer,
  type AudienceStep,
} from './lib/campaignAudience';
import { validateEmail } from './lib/emailValidation';
import { describeError } from './lib/logSafe';
import { runtimeEnv } from './lib/email/env';
import { sendOpsEmail } from './resendHealth';
import { DIAGNOSTIC_FOLLOW_UP_DELAY_MS, followUpCutoff } from './lib/diagnosticFollowUp';
import { appUrl, unsubscribeLinks } from './lib/jobSearchEmailGate';
import { inAudience } from './lib/newsletterAudience';
import {
  extraLineApplies,
  extraLineValidator,
  firstNameOf,
  plainImageValidator,
  plainSenderValidator,
  profileSegmentValidator,
  secondBrakeValidator,
  renderPlainEmail,
  validatePlainContent,
  type PlainContent,
} from './lib/plainEmail';
import { UNSUBSCRIBE_TOKEN_TTL_MS } from './lib/unsubscribeTokens';
import { normalizeEmail } from './lib/utils';
import {
  assertEditable,
  audienceChanged,
  audienceValidator,
  checkedAudience,
  PLAIN_EDITION_NUMBER,
  firstNameFor,
  personalizationFor,
  campaignIdempotencyKey,
  hasUnresolvedAttempts,
  ATTEMPT_REPLAY_WINDOW_MS,
  type DeliveryResult,
  sendToRecipients,
  splitContextFor,
} from './newsletterEditions';

/**
 * Campaign sends on top of the Career Drop pipeline (convex/newsletterEditions.ts):
 * plain editions, the audience preview per filter, the single-address test
 * send, per-edition engagement stats and the diagnostic follow-up automation.
 * Every public function is admin-only.
 */

const TITLE_MAX = 200;

function checkTitle(title: string): void {
  if (!title.trim()) throw new Error('El título interno es obligatorio');
  if (title.length > TITLE_MAX) throw new Error(`El título no puede superar ${TITLE_MAX} caracteres`);
}

/** Admin: create a plain campaign edition (draft). */
export const createPlain = mutation({
  args: {
    title: v.string(),
    subject: v.string(),
    preheader: v.optional(v.string()),
    body: v.string(),
    sender: v.optional(plainSenderValidator),
    extraLine: v.optional(extraLineValidator),
    image: v.optional(plainImageValidator),
    audience: audienceValidator,
  },
  handler: async (ctx, { title, audience, ...content }) => {
    await requireAdmin(ctx);
    checkTitle(title);
    const plain: PlainContent = { ...content, subject: content.subject.trim() };
    if (!plain.preheader) delete plain.preheader;
    if (!plain.extraLine) delete plain.extraLine;
    if (!plain.image) delete plain.image;
    validatePlainContent(plain);
    // Not a Career Drop issue: the next template edition keeps its number.
    const editionNumber = PLAIN_EDITION_NUMBER;
    const now = Date.now();
    const id = await ctx.db.insert('newsletterEditions', {
      editionNumber,
      title: title.trim(),
      previewText: plain.preheader ?? '',
      kind: 'plain',
      plain,
      audience: await checkedAudience(ctx, audience),
      contentFormat: 'raw',
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    });
    return { id, editionNumber };
  },
});

/**
 * Admin: update a plain edition. Left out keeps a field; `null` clears the
 * preheader, the sender (back to Laura), the extra line or the image.
 */
export const updatePlain = mutation({
  args: {
    id: v.id('newsletterEditions'),
    title: v.optional(v.string()),
    subject: v.optional(v.string()),
    preheader: v.optional(v.union(v.null(), v.string())),
    body: v.optional(v.string()),
    sender: v.optional(v.union(v.null(), plainSenderValidator)),
    extraLine: v.optional(v.union(v.null(), extraLineValidator)),
    image: v.optional(v.union(v.null(), plainImageValidator)),
    audience: audienceValidator,
  },
  handler: async (ctx, { id, title, subject, preheader, body, sender, extraLine, image, audience }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) throw new Error('Edition not found');
    if (edition.kind !== 'plain' || !edition.plain) throw new Error('Not a plain edition');
    assertEditable(edition);
    if (title !== undefined) checkTitle(title);
    const plain: PlainContent = { ...edition.plain };
    if (subject !== undefined) plain.subject = subject.trim();
    if (body !== undefined) plain.body = body;
    if (preheader === null || preheader === '') delete plain.preheader;
    else if (preheader !== undefined) plain.preheader = preheader;
    if (sender === null) delete plain.sender;
    else if (sender !== undefined) plain.sender = sender;
    if (extraLine === null) delete plain.extraLine;
    else if (extraLine !== undefined) plain.extraLine = extraLine;
    if (image === null) delete plain.image;
    else if (image !== undefined) plain.image = image;
    validatePlainContent(plain);
    const patch: Partial<Doc<'newsletterEditions'>> = {
      plain,
      previewText: plain.preheader ?? '',
      updatedAt: Date.now(),
    };
    if (title !== undefined) patch.title = title.trim();
    if (audience !== undefined) {
      const next = await checkedAudience(ctx, audience, id);
      if (edition.automation && next?.split) throw new Error('El seguimiento automático no admite un test A/B');
      if (audienceChanged(edition.audience, next)) {
        patch.audience = next;
        patch.splitFrozenAt = undefined;
      }
    }
    await ctx.db.patch(id, patch);
    return { success: true };
  },
});

/**
 * Admin: the exact email a recipient gets (subject, sender, HTML and text),
 * with the first name stored for `email` or the given `sampleName` (none: the
 * greeting falls back). The extra line follows `email`'s diagnostic profile,
 * or the `segment` / `secondBrake` given (they win over `email`'s). The
 * unsubscribe link is a placeholder.
 */
export const previewEdition = query({
  args: {
    id: v.id('newsletterEditions'),
    email: v.optional(v.string()),
    sampleName: v.optional(v.string()),
    segment: v.optional(profileSegmentValidator),
    secondBrake: v.optional(secondBrakeValidator),
  },
  handler: async (ctx, { id, email, sampleName, segment, secondBrake }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) throw new Error('Edition not found');
    if (edition.kind !== 'plain' || !edition.plain) throw new Error('Only plain editions have a server preview');
    const address = email ? normalizeEmail(email) : undefined;
    const firstName =
      sampleName !== undefined ? firstNameOf(sampleName) : address ? await firstNameFor(ctx, address) : '';
    const stored = address ? await diagnosticProfileFor(ctx.db, address) : {};
    const profile = { segment: segment ?? stored.segment, secondBrake: secondBrake ?? stored.secondBrake };
    const showExtraLine = edition.plain.extraLine ? extraLineApplies(edition.plain.extraLine, profile) : false;
    const baseUrl = appUrl();
    const rendered = renderPlainEmail(
      edition.plain,
      { firstName, unsubscribeUrl: unsubscribeLinks(baseUrl, 'preview').page, showExtraLine },
      baseUrl,
    );
    return { ...rendered, firstName, showExtraLine };
  },
});

/** Active rows per preview page: each may cost a few index reads, so a page stays far inside query limits. */
export const PREVIEW_PAGE_SIZE = 100;
/** Pages one preview reads: 5,000 subscribers and some margin. */
const PREVIEW_MAX_PAGES = 60;

type AudienceFunnel = {
  recipients: number;
  /** Active rows looked at. */
  active: number;
  /** How many each filter left out, in order (`consent` first). */
  excludedBy: Record<AudienceStep, number>;
};

/** Internal: throws unless the caller (an action's identity) is an admin. */
export const checkAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return true;
  },
});

/** Actions have no database: they check the admin role through `checkAdmin`. */
async function requireAdminAccess(ctx: ActionCtx): Promise<void> {
  await ctx.runQuery(internal.newsletterCampaign.checkAdmin, {});
}

/**
 * Gate of the inactive rule's internal functions: an admin, or a run an admin
 * left scheduled (`scheduleInactiveRun`) that is executing right now. The row
 * is the authorization: only `scheduleInactiveRun` creates one.
 */
async function requireAdminOrInactiveRun(
  ctx: QueryCtx | MutationCtx,
  runId: Id<'scheduledInactiveRuns'> | undefined,
): Promise<void> {
  if (runId === undefined) {
    await requireAdmin(ctx);
    return;
  }
  const run = await ctx.db.get(runId);
  const live = run?.status === 'running' && Date.now() - (run.startedAt ?? 0) < INACTIVE_RUN_WINDOW_MS;
  if (!live) throw new Error('Not authorized');
}

/** A scheduled run authorizes its internals this long after it starts (actions stop at 10 min). */
const INACTIVE_RUN_WINDOW_MS = 15 * 60 * 1000;
/** The watchdog looks at a scheduled run this long after its time. */
const INACTIVE_WATCHDOG_MS = 20 * 60 * 1000;

/** Internal (admin-gated): one page of the audience funnel. */
export const audiencePage = internalQuery({
  args: {
    editionId: v.optional(v.id('newsletterEditions')),
    audience: v.optional(editionAudienceValidator),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { editionId, audience, cursor }) => {
    await requireAdmin(ctx);
    let target = audience;
    let edition: Doc<'newsletterEditions'> | null = null;
    if (editionId) {
      edition = await ctx.db.get(editionId);
      if (!edition) throw new Error('Edition not found');
      target = edition.audience;
    }
    const split = await splitContextFor(ctx, edition ?? { audience: target }, Date.now());
    const page = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_status', (q) => q.eq('status', 'active'))
      .paginate({ cursor, numItems: PREVIEW_PAGE_SIZE });
    const excludedBy = Object.fromEntries(AUDIENCE_STEPS.map((step) => [step, 0])) as Record<AudienceStep, number>;
    let recipients = 0;
    for (const subscriber of page.page) {
      const failed = await firstFailedStep(ctx.db, subscriber, target, split);
      if (failed) excludedBy[failed] += 1;
      else recipients += 1;
    }
    return {
      recipients,
      active: page.page.length,
      excludedBy,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Admin: how many subscribers an audience reaches and how many each filter
 * leaves out. Pass `editionId` for a stored edition (its frozen split
 * included), or `audience` for a draft one (an A/B arm counts as if frozen
 * now). Reads the subscribers page by page, so it stays inside Convex limits.
 */
export const previewCampaignAudience = action({
  args: { editionId: v.optional(v.id('newsletterEditions')), audience: v.optional(editionAudienceValidator) },
  handler: async (ctx, { editionId, audience }): Promise<AudienceFunnel> => {
    await requireAdminAccess(ctx);
    const total: AudienceFunnel = {
      recipients: 0,
      active: 0,
      excludedBy: Object.fromEntries(AUDIENCE_STEPS.map((step) => [step, 0])) as Record<AudienceStep, number>,
    };
    let cursor: string | null = null;
    for (let page = 0; page < PREVIEW_MAX_PAGES; page++) {
      const result: AudienceFunnel & { continueCursor: string; isDone: boolean } = await ctx.runQuery(
        internal.newsletterCampaign.audiencePage,
        { editionId, audience, cursor },
      );
      total.recipients += result.recipients;
      total.active += result.active;
      for (const step of AUDIENCE_STEPS) total.excludedBy[step] += result.excludedBy[step];
      if (result.isDone) return total;
      cursor = result.continueCursor;
    }
    throw new Error(
      `More than ${PREVIEW_MAX_PAGES * PREVIEW_PAGE_SIZE} active subscribers: the preview cannot count them all`,
    );
  },
});

/**
 * Admin: send exactly what recipients get to ONE address (no [TEST] prefix,
 * that address's own first name). Its unsubscribe link is a real, single-use
 * `test` token: it opens the unsubscribe page and changes no subscription.
 * Nothing is recorded as a delivery, so the address still gets the real send.
 */
export const sendTestTo = mutation({
  args: { id: v.id('newsletterEditions'), email: v.string() },
  handler: async (ctx, { id, email }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) throw new Error('Edition not found');
    const address = normalizeEmail(email);
    if (address.length > 320 || !validateEmail(address).ok) throw new Error('Email no válido');
    const token = crypto.randomUUID();
    const now = Date.now();
    await ctx.db.insert('newsletterUnsubscribeTokens', {
      email: address,
      token,
      createdAt: now,
      expiresAt: now + UNSUBSCRIBE_TOKEN_TTL_MS,
      used: false,
      scope: 'test',
    });
    await ctx.scheduler.runAfter(0, internal.newsletterCampaign.deliverTest, { editionId: id, email: address, token });
    // Queued, not sent: Resend's answer arrives in the scheduled action.
    return { success: true, queued: true };
  },
});

/** Internal: the test send scheduled by `sendTestTo`. */
export const deliverTest = internalAction({
  args: { editionId: v.id('newsletterEditions'), email: v.string(), token: v.string() },
  handler: async (ctx, { editionId, email, token }) => {
    const edition = await ctx.runQuery(internal.newsletterEditions.getEditionInternal, { id: editionId });
    if (!edition) return { success: false, error: 'Edition not found' };
    const personalization: { firstName: string; showExtraLine?: boolean } = await ctx.runQuery(
      internal.newsletterCampaign.personalizationInternal,
      { email, editionId },
    );
    const result = await sendToRecipients(
      ctx,
      edition,
      [{ email, unsubscribeToken: token, ...personalization }],
      undefined,
    );
    return { success: result.delivered.length === 1, errorCount: result.errorCount };
  },
});

/** Internal: what a test send to `email` is personalised with (its first name and extra line). */
export const personalizationInternal = internalQuery({
  args: { email: v.string(), editionId: v.id('newsletterEditions') },
  handler: async (ctx, { email, editionId }): Promise<{ firstName: string; showExtraLine?: boolean }> => {
    const edition = await ctx.db.get(editionId);
    return personalizationFor(ctx, email, edition?.plain);
  },
});

const STATS_MAX_EDITIONS = 20;
/** Delivery rows one stats call reads, across its editions: three editions of 5,000 recipients. */
const STATS_ROW_BUDGET = 15_000;

/**
 * Admin: per-edition engagement from the Resend webhook, unique recipients
 * each (an A/B test reads the arms side by side). Rates are over delivered.
 */
export const getEditionStats = query({
  args: { ids: v.array(v.id('newsletterEditions')) },
  handler: async (ctx, { ids }) => {
    await requireAdmin(ctx);
    if (ids.length > STATS_MAX_EDITIONS) throw new Error(`Como mucho ${STATS_MAX_EDITIONS} ediciones`);
    const stats = [];
    let budget = STATS_ROW_BUDGET;
    for (const id of ids) {
      const edition = await ctx.db.get(id);
      if (!edition) throw new Error('Edition not found');
      const deliveries = await ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', id))
        .take(budget + 1);
      if (deliveries.length > budget) {
        throw new Error(`More than ${STATS_ROW_BUDGET} deliveries in one call: ask for fewer editions at a time`);
      }
      budget -= deliveries.length;
      let accepted = 0;
      let delivered = 0;
      let opened = 0;
      let clicked = 0;
      let bounced = 0;
      let hardBounced = 0;
      let complained = 0;
      let failedCount = 0;
      let suppressed = 0;
      let unresolvedExpired = 0;
      for (const row of deliveries) {
        if (row.attemptExpiredAt !== undefined && row.deliveredAt === undefined) unresolvedExpired += 1;
        if (row.deliveredAt === undefined) continue;
        // Resend accepted it but its own suppression list stopped it: not a delivery.
        if (row.suppressedAt !== undefined) {
          suppressed += 1;
          continue;
        }
        accepted += 1;
        if (row.deliveryConfirmedAt !== undefined) delivered += 1;
        if (row.openedAt !== undefined) opened += 1;
        if (row.clickedAt !== undefined) clicked += 1;
        if (row.bouncedAt !== undefined) bounced += 1;
        if (row.hardBouncedAt !== undefined) hardBounced += 1;
        if (row.complainedAt !== undefined) complained += 1;
        if (row.failedAt !== undefined) failedCount += 1;
      }
      // Rates are over what reached the inbox server once Resend reports it; over accepted until then.
      const base = delivered || accepted;
      const rate = (n: number) => (base ? Math.round((n / base) * 1000) / 10 : 0);
      stats.push({
        id,
        title: edition.title,
        subject: edition.plain?.subject ?? edition.title,
        status: edition.status,
        split: edition.audience?.split,
        /** Resend accepted it. */
        accepted,
        /** The receiving server took it (`email.delivered`). */
        delivered,
        uniqueOpens: opened,
        uniqueClicks: clicked,
        bounces: bounced,
        hardBounces: hardBounced,
        complaints: complained,
        /** Resend's `email.failed`: accepted but never sent. */
        failed: failedCount,
        /** Resend's `email.suppressed`: accepted, never sent. */
        suppressed,
        /** Attempts left unresolved past the 23 h replay window: maybe received, check by hand. */
        unresolvedExpired,
        rateBase: delivered ? ('delivered' as const) : ('accepted' as const),
        openRate: rate(opened),
        clickRate: rate(clicked),
      });
    }
    return stats;
  },
});

// ============================================
// Diagnostic follow-up automation (E03)
// ============================================

const FOLLOW_UP_RETRY_MS = 15 * 60 * 1000;

const FOLLOW_UP_MAX_ATTEMPTS = 3;

async function followUpConfig(ctx: { db: GenericDatabaseReader<DataModel> }) {
  return ctx.db
    .query('newsletterAutomations')
    .withIndex('by_key', (q) => q.eq('key', 'diagnosticFollowUp'))
    .first();
}

/** Admin: the follow-up configuration (off until an admin switches it on). */
export const getDiagnosticFollowUp = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const row = await followUpConfig(ctx);
    return {
      enabled: row?.enabled ?? false,
      editionId: row?.editionId ?? null,
      sendBefore: row?.sendBefore ?? null,
      startsAt: row?.startsAt ?? null,
      updatedAt: row?.updatedAt ?? null,
    };
  },
});

/**
 * Admin: switch the follow-up on or off, or change its edition and deadline.
 * On needs a plain draft edition without an A/B split (it becomes the
 * automation's: schedule, send and delete refuse it from then on) and a future
 * `sendBefore` instant. Off only flips the switch, even if the edition is gone.
 * `startsAt` (optional, before `sendBefore`; `null` clears it): diagnostics
 * completed before it get no follow-up, so it can be switched on ahead of time.
 */
export const setDiagnosticFollowUp = mutation({
  args: {
    enabled: v.boolean(),
    editionId: v.optional(v.id('newsletterEditions')),
    sendBefore: v.optional(v.number()),
    startsAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const row = await followUpConfig(ctx);
    const editionId = args.editionId ?? row?.editionId;
    const sendBefore = args.sendBefore ?? row?.sendBefore;
    const startsAt = args.startsAt === null ? undefined : (args.startsAt ?? row?.startsAt);
    const now = Date.now();
    if (args.sendBefore !== undefined && !Number.isFinite(args.sendBefore)) throw new Error('sendBefore no válido');
    if (typeof args.startsAt === 'number' && !Number.isFinite(args.startsAt)) throw new Error('startsAt no válido');
    if (startsAt !== undefined && sendBefore !== undefined && startsAt >= sendBefore) {
      throw new Error('startsAt debe ser anterior a sendBefore');
    }
    if (
      args.enabled &&
      startsAt !== undefined &&
      sendBefore !== undefined &&
      startsAt + DIAGNOSTIC_FOLLOW_UP_DELAY_MS >= followUpCutoff(sendBefore)
    ) {
      throw new Error('Con ese startsAt ningún diagnóstico llegaría a tiempo antes de sendBefore');
    }
    if (args.enabled) {
      if (!editionId) throw new Error('Falta la edición del seguimiento');
      if (sendBefore === undefined || sendBefore <= now) throw new Error('sendBefore debe ser un instante futuro');
    }
    // The edition is loaded and validated only when it is used: switching on,
    // or linking a new one.
    if (editionId && (args.enabled || args.editionId !== undefined)) {
      const edition = await ctx.db.get(editionId);
      if (!edition) throw new Error('Edition not found');
      if (edition.kind !== 'plain' || !edition.plain) throw new Error('El seguimiento necesita una edición simple');
      if (edition.audience?.split) throw new Error('El seguimiento automático no admite un test A/B');
      if (edition.automation === undefined && edition.status !== 'draft') {
        throw new Error('El seguimiento necesita una edición en borrador');
      }
      if (edition.automation === undefined)
        await ctx.db.patch(editionId, { automation: 'diagnosticFollowUp', updatedAt: now });
    }
    // The edition it replaces is an ordinary draft again, unless it already
    // reached someone: then it stays marked, so it can never be broadcast.
    if (row?.editionId && row.editionId !== editionId) {
      const previous = await ctx.db.get(row.editionId);
      const reached = (previous?.recipientCount ?? 0) + (previous?.skippedCount ?? 0) > 0;
      // `firstClaimedAt`: an attempt was granted, so someone may have it.
      if (previous?.automation && !reached && previous.firstClaimedAt === undefined) {
        await ctx.db.patch(previous._id, { automation: undefined, updatedAt: now });
      }
    }
    const fields = { enabled: args.enabled, editionId, sendBefore, startsAt, updatedAt: now };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert('newsletterAutomations', { key: 'diagnosticFollowUp', ...fields });
    return { success: true, enabled: args.enabled };
  },
});

/**
 * Admin: lift the delivery suppression the webhook set on an address (a
 * bounced mailbox that works again, a complaint the user takes back by
 * writing to admin@), on the subscriber row and on the job-search reminders
 * of the accounts whose failing or current address it is (lib/jobSearchOptOut.ts).
 * `reminderAccounts` says how many. Consent is
 * untouched: an unsubscribed or pending row still receives nothing, and
 * reminders stay off until the user turns them on.
 */
export const liftSuppression = mutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    await requireAdmin(ctx);
    const normalized = normalizeEmail(email);
    // Rows written before emails were normalized may keep their casing: a
    // bounded scan finds those when the index does not.
    const subscriber =
      (await ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', normalized))
        .first()) ??
      (await ctx.db.query('newsletterSubscribers').take(LEGACY_SCAN_LIMIT)).find(
        (row) => normalizeEmail(row.email) === normalized,
      );
    const reminders = await liftJobSearchSuppression(ctx, normalized);
    if (!subscriber && reminders === 0) throw new Error('Subscriber not found');
    if (subscriber?.deliverySuppressedAt === undefined) {
      return { success: true, lifted: reminders > 0, reminderAccounts: reminders };
    }
    await ctx.db.patch(subscriber._id, { deliverySuppressedAt: undefined, deliverySuppressedReason: undefined });
    return { success: true, lifted: true, reminderAccounts: reminders };
  },
});

type FollowUpPlan =
  | { send: false; reason: string }
  | {
      send: true;
      editionId: Id<'newsletterEditions'>;
      plain: PlainContent;
      leaseOwner: string;
      recipient: {
        email: string;
        unsubscribeToken: string;
        firstName: string;
        showExtraLine: boolean;
        tokenId: Id<'newsletterUnsubscribeTokens'>;
      };
    };

/** A granted attempt holds the slot this long; a run that dies frees it then. */
const FOLLOW_UP_LEASE_MS = 10 * 60 * 1000;

/** The address's follow-up slot: one per address and automation, whatever its edition. */
async function slotFor(ctx: { db: GenericDatabaseReader<DataModel> }, email: string) {
  return ctx.db
    .query('newsletterUnsubscribeTokens')
    .withIndex('by_automation_email', (q) => q.eq('automation', 'diagnosticFollowUp').eq('email', email))
    .first();
}

/**
 * Internal: whether the follow-up goes to `email` now, granting one attempt.
 * The slot is the address's one token for this automation. A slot that
 * already had an attempt is never deleted and never moves edition: it is
 * resolved on its own (frozen) edition with its own key, so nobody gets the
 * follow-up twice, even after the edition is replaced. A never-attempted slot
 * moves to the automation's current edition, and is released (deleted) when
 * the run sends nothing: switched off, past the deadline, not an active
 * consented subscriber, outside the audience, a Pro buyer. Granting an
 * attempt is atomic: a lease (owner and expiry) so two runs never attempt at
 * once, the attempt count, and the edition's `firstClaimedAt`, which
 * freezes it. `attemptedAt` is written by the per-send claim
 * (`newsletterEditions.claimRecipientSend`), just before Resend is called.
 */
export const planDiagnosticFollowUp = internalMutation({
  args: { slotId: v.id('newsletterUnsubscribeTokens') },
  handler: async (ctx, { slotId }): Promise<FollowUpPlan> => {
    const now = Date.now();
    // The job names its slot; the send path never creates one. A slot that is
    // gone, or no longer the address's slot (replaced), sends nothing.
    const slot = await ctx.db.get(slotId);
    if (!slot || slot.automation !== 'diagnosticFollowUp') return { send: false, reason: 'noSlot' };
    const email = slot.email;
    const current = await slotFor(ctx, email);
    if (current?._id !== slot._id) return { send: false, reason: 'replacedSlot' };
    if (slot.deliveredAt !== undefined || slot.skippedAt !== undefined) return { send: false, reason: 'alreadySent' };
    // Unresolved past the replay window: counted as reached, checked by hand.
    if (slot.attemptExpiredAt !== undefined) return { send: false, reason: 'expired' };
    // Another run holds it: wait, never attempt twice at once.
    if (slot.followUpLeaseUntil !== undefined && slot.followUpLeaseUntil > now)
      return { send: false, reason: 'leased' };
    // Not due yet: an early run (a duplicate job, a clock skew) sends nothing.
    if (slot.followUpDueAt !== undefined && slot.followUpDueAt > now) return { send: false, reason: 'notDue' };
    const config = await followUpConfig(ctx);
    // Attempted = Resend was called for it (`attemptedAt`, written by the per-send claim).
    const attempted = slot.attemptedAt !== undefined;
    const release = async (reason: string): Promise<FollowUpPlan> => {
      if (!attempted) {
        // Only a slot no attempt touched may go.
        await ctx.db.delete(slot._id);
      } else {
        // An attempted slot may have reached the inbox: keep it, stop it being
        // due, and once past the replay window mark it for the manual check.
        const expired = now - (slot.attemptedAt ?? now) > ATTEMPT_REPLAY_WINDOW_MS;
        await ctx.db.patch(slot._id, { followUpDueAt: undefined, ...(expired ? { attemptExpiredAt: now } : {}) });
      }
      return { send: false, reason };
    };
    if (!config?.enabled || !config.editionId) return release('disabled');
    if (config.sendBefore === undefined || now >= followUpCutoff(config.sendBefore)) return release('pastDeadline');
    // A slot claimed before the automation's start (set later) never sends a first attempt.
    if (!attempted && config.startsAt !== undefined && slot.createdAt < config.startsAt) return release('beforeStart');
    if ((slot.followUpAttempts ?? 0) >= FOLLOW_UP_MAX_ATTEMPTS) return { send: false, reason: 'attemptsExhausted' };

    // An attempted slot finishes on its own edition; a fresh one follows the automation.
    const editionId = attempted && slot.editionId ? slot.editionId : config.editionId;
    const edition = await ctx.db.get(editionId);
    if (!edition || edition.kind !== 'plain' || !edition.plain || edition.automation !== 'diagnosticFollowUp') {
      return release('noEdition');
    }
    const subscriber = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    if (!subscriber || !inAudience(subscriber)) return release('notSubscribed');
    const failed = await firstFailedStep(ctx.db, subscriber, edition.audience, {
      frozenAt: now,
      siblingEditionIds: [],
    });
    if (failed) return release(`audience:${failed}`);
    if (await isProBuyer(ctx.db, email)) return release('proBuyer');

    const leaseOwner = crypto.randomUUID();
    // The first name is fixed the first time, so every attempt sends the same bytes.
    const firstName = slot.firstName ?? (await firstNameFor(ctx, email));
    // Fixed once attempted (same bytes on every retry); a fresh slot follows its current edition.
    const showExtraLine =
      attempted && slot.showExtraLine !== undefined
        ? slot.showExtraLine
        : ((await personalizationFor(ctx, email, edition.plain)).showExtraLine ?? false);
    await ctx.db.patch(slot._id, {
      editionId,
      firstName,
      showExtraLine,
      subscriberId: slot.subscriberId ?? subscriber._id,
      followUpAttempts: (slot.followUpAttempts ?? 0) + 1,
      followUpDueAt: now + FOLLOW_UP_RETRY_MS,
      followUpLeaseOwner: leaseOwner,
      followUpLeaseUntil: now + FOLLOW_UP_LEASE_MS,
    });
    if (edition.firstClaimedAt === undefined) await ctx.db.patch(edition._id, { firstClaimedAt: now });
    return {
      send: true,
      editionId,
      plain: edition.plain,
      leaseOwner,
      recipient: { email, unsubscribeToken: slot.token, firstName, showExtraLine, tokenId: slot._id },
    };
  },
});

/**
 * Internal: the attempt `leaseOwner` holds is over. On failure (no PII in
 * `error`) the slot is due again in 15 minutes; returns whether another
 * attempt is left. A run that lost its lease changes nothing.
 */
export const finishFollowUpAttempt = internalMutation({
  args: { tokenId: v.id('newsletterUnsubscribeTokens'), leaseOwner: v.string(), error: v.optional(v.string()) },
  handler: async (ctx, { tokenId, leaseOwner, error }): Promise<boolean> => {
    const slot = await ctx.db.get(tokenId);
    if (!slot || slot.followUpLeaseOwner !== leaseOwner) return false;
    const done = slot.deliveredAt !== undefined || slot.skippedAt !== undefined;
    await ctx.db.patch(tokenId, {
      followUpLeaseOwner: undefined,
      followUpLeaseUntil: undefined,
      ...(error ? { followUpLastError: error.slice(0, 200) } : {}),
      ...(done ? { followUpDueAt: undefined } : { followUpDueAt: Date.now() + FOLLOW_UP_RETRY_MS }),
    });
    return !done && error !== undefined && (slot.followUpAttempts ?? 0) < FOLLOW_UP_MAX_ATTEMPTS;
  },
});

/**
 * Internal: scheduled by `careerDiagnosticLeads.submit` 24 h after a
 * diagnostic (and by retries and the sweep). Sends the follow-up when
 * `planDiagnosticFollowUp` grants an attempt, with the delivery's own
 * idempotency key (`campaign-<editionId>-<tokenId>`). A failure (a thrown
 * send or record, or a stop from Resend) is caught here, logged without PII,
 * stored on the slot and retried 15 minutes later, at most 3 attempts in all.
 */
export const sendDiagnosticFollowUp = internalAction({
  args: { slotId: v.id('newsletterUnsubscribeTokens') },
  handler: async (ctx, { slotId }): Promise<{ sent: boolean; reason?: string }> => {
    // The slot decides the edition (its own once attempted, the automation's otherwise).
    const plan: FollowUpPlan = await ctx.runMutation(internal.newsletterCampaign.planDiagnosticFollowUp, { slotId });
    if (!plan.send) return { sent: false, reason: plan.reason };
    const { recipient, leaseOwner } = plan;
    let error: string | undefined;
    let sent = false;
    let refused = false;
    try {
      const result: DeliveryResult = await ctx.runAction(internal.sendNewsletter.sendPlainBatch, {
        plain: plan.plain,
        editionId: plan.editionId,
        recipients: [
          {
            email: recipient.email,
            unsubscribeToken: recipient.unsubscribeToken,
            firstName: recipient.firstName,
            showExtraLine: recipient.showExtraLine,
            tokenId: recipient.tokenId,
            idempotencyKey: campaignIdempotencyKey(plan.editionId, recipient.tokenId),
            // The final per-send claim checks this run still holds the slot's lease.
            leaseOwner,
          },
        ],
      });
      if (result.errorCount > 0) throw new Error('Resend did not take the email; retrying later');
      sent = result.delivered.length === 1;
      refused = result.skipped.length === 1;
    } catch (err) {
      error = describeError(err);
      console.error('Diagnostic follow-up attempt failed:', error);
    }
    const retry: boolean = await ctx.runMutation(internal.newsletterCampaign.finishFollowUpAttempt, {
      tokenId: recipient.tokenId,
      leaseOwner,
      error,
    });
    if (retry) {
      await ctx.scheduler.runAfter(FOLLOW_UP_RETRY_MS, internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId });
    }
    if (error) return { sent: false, reason: 'failed' };
    return { sent, reason: refused ? 'refused' : undefined };
  },
});

/** Slots a sweep run looks at; the 5-minute grace leaves due jobs to their own schedule. */
const SWEEP_BATCH = 50;
const SWEEP_GRACE_MS = 5 * 60 * 1000;

/**
 * Internal (cron, every 30 minutes): recover follow-up slots whose job never
 * ran or never finished (past due, undelivered, no live lease, attempts left)
 * by scheduling them again; slots that are done stop being due. The job takes
 * the lease itself, so the sweep and a pending retry never attempt together.
 */
export const sweepDiagnosticFollowUps = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_followUpDueAt', (q) => q.gt('followUpDueAt', 0).lt('followUpDueAt', now - SWEEP_GRACE_MS))
      .take(SWEEP_BATCH);
    let rescheduled = 0;
    for (const slot of due) {
      const done =
        slot.deliveredAt !== undefined ||
        slot.skippedAt !== undefined ||
        slot.attemptExpiredAt !== undefined ||
        (slot.followUpAttempts ?? 0) >= FOLLOW_UP_MAX_ATTEMPTS;
      if (done) {
        await ctx.db.patch(slot._id, { followUpDueAt: undefined });
        continue;
      }
      if (slot.followUpLeaseUntil !== undefined && slot.followUpLeaseUntil > now) continue;
      // Due now: the job takes the lease (and pushes the due time) itself.
      await ctx.scheduler.runAfter(0, internal.newsletterCampaign.sendDiagnosticFollowUp, { slotId: slot._id });
      rescheduled++;
    }
    return { looked: due.length, rescheduled };
  },
});

/**
 * Admin: give up on an A/B arm (`a`/`b`) that is a draft, scheduled or failed.
 * It never sends from then on, and the `rest` of its key may go: it takes the
 * arm's bucket, except whoever the arm already reached.
 */
export const abandonArm = mutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) throw new Error('Edition not found');
    const arm = edition.audience?.split?.arm;
    if (!arm || arm === 'rest') throw new Error('Only an A/B arm (a or b) can be abandoned');
    if (edition.status === 'sending' || edition.status === 'sent') {
      throw new Error('This arm is sending or sent; it cannot be abandoned');
    }
    if (edition.abandonedAt !== undefined) return { success: true, abandoned: false };
    // An attempt whose answer was never recorded may have reached its address:
    // resolve it first (sendNow replays it idempotently within Resend's 24 h).
    // Unless that address is no longer eligible: the rest will not reach it either.
    // Same test as the per-send claim: consent, suppression and the arm's filters.
    const split = await splitContextFor(ctx, edition, Date.now());
    const stillEligible = async (token: Doc<'newsletterUnsubscribeTokens'>) => {
      const subscriber = token.subscriberId
        ? await ctx.db.get(token.subscriberId)
        : await ctx.db
            .query('newsletterSubscribers')
            .withIndex('by_email', (q) => q.eq('email', token.email))
            .first();
      return subscriber !== null && (await firstFailedStep(ctx.db, subscriber, edition.audience, split)) === null;
    };
    // Past the replay window: already counted as reached and never resent.
    const ignorable = async (token: Doc<'newsletterUnsubscribeTokens'>) =>
      token.attemptExpiredAt !== undefined || !(await stillEligible(token));
    if (await hasUnresolvedAttempts(ctx, id, ignorable)) {
      throw new Error(
        'This arm has sends whose answer was never recorded: retry it with sendNow first (it resolves them without sending twice)',
      );
    }
    const now = Date.now();
    await ctx.db.patch(id, {
      abandonedAt: now,
      status: edition.status === 'scheduled' ? 'draft' : edition.status,
      sendError: 'Abandoned A/B arm',
      updatedAt: now,
    });
    return { success: true, abandoned: true };
  },
});

// ============================================
// Campaign-inactive rule (list hygiene)
// ============================================

const INACTIVE_MAX_EDITIONS = 20;
/** Active rows per page: each costs one index read per edition (and, for a match, a few more). */
const INACTIVE_PAGE_SIZE = 100;
const INACTIVE_MAX_PAGES = 60;
/** Delivery rows per stats page of one edition. */
const INACTIVE_STATS_PAGE_SIZE = 500;
const INACTIVE_STATS_MAX_PAGES = 40;
/** Rows one undo call clears; a bigger run is undone by calling it again (`more`). */
const UNMARK_BATCH = 500;

export type InactiveCounts = {
  /** Active rows looked at. */
  active: number;
  /** Of those, with valid consent and not suppressed: the only rows the rule considers. */
  consented: number;
  /** Consented, but delivered none of the editions (joined later, bounced, left out): never marked. */
  notReached: number;
  /** Opened or clicked one of the editions, did a diagnostic since the campaign started, or bought Pro. */
  engaged: number;
  /** Delivered at least one and engaged in none of those ways: the rule's matches (already marked included). */
  inactive: number;
  /** Matches marked by an earlier run: left as they are. */
  alreadyMarked: number;
  /** Rows this run marked (0 on a dry run). */
  marked: number;
};

/** Per edition: deliveries as the rule counts them, unique opens and unique clicks. */
export type InactiveEditionStats = {
  id: Id<'newsletterEditions'>;
  delivered: number;
  opened: number;
  clicked: number;
  /** No more opens than clicks: open tracking may be off (check Resend before a real run). A warning only. */
  opensMaybeOff: boolean;
};

type EditionRule = { id: Id<'newsletterEditions'>; requireConfirmed: boolean };

const emptyInactiveCounts = (): InactiveCounts => ({
  active: 0,
  consented: 0,
  notReached: 0,
  engaged: 0,
  inactive: 0,
  alreadyMarked: 0,
  marked: 0,
});

/**
 * A delivery as the rule counts it: Resend accepted it, and neither bounced,
 * failed nor suppressed it. When the edition gets `email.delivered` events
 * (`requireConfirmed`), only a confirmed delivery counts.
 */
function deliveredForRule(token: Doc<'newsletterUnsubscribeTokens'>, requireConfirmed: boolean): boolean {
  if (token.deliveredAt === undefined) return false;
  if (token.suppressedAt !== undefined || token.bouncedAt !== undefined || token.failedAt !== undefined) return false;
  return !requireConfirmed || token.deliveryConfirmedAt !== undefined;
}

/**
 * Internal (admin-gated): the editions exist, are distinct, and are done or
 * ongoing on purpose: `sent`, an abandoned A/B arm, or the diagnostic
 * follow-up's edition (E03, sent one by one, never `sent`). Returns when the
 * campaign started: the earliest first claim or send among them.
 */
export const checkInactiveEditions = internalQuery({
  args: { editionIds: v.array(v.id('newsletterEditions')), runId: v.optional(v.id('scheduledInactiveRuns')) },
  handler: async (ctx, { editionIds, runId }): Promise<{ campaignStart: number | null }> => {
    await requireAdminOrInactiveRun(ctx, runId);
    if (editionIds.length === 0 || editionIds.length > INACTIVE_MAX_EDITIONS) {
      throw new Error(`Entre 1 y ${INACTIVE_MAX_EDITIONS} ediciones`);
    }
    if (new Set(editionIds).size !== editionIds.length) throw new Error('Ediciones repetidas');
    let campaignStart: number | null = null;
    for (const id of editionIds) {
      const edition = await ctx.db.get(id);
      if (!edition) throw new Error('Edition not found');
      const allowed =
        edition.status === 'sent' || edition.abandonedAt !== undefined || edition.automation === 'diagnosticFollowUp';
      if (!allowed) {
        throw new Error(
          'Cada edición debe estar enviada (sent), ser un grupo A/B abandonado o la de la automatización de seguimiento',
        );
      }
      const started = edition.firstClaimedAt ?? edition.sentAt;
      if (started !== undefined && (campaignStart === null || started < campaignStart)) campaignStart = started;
    }
    return { campaignStart };
  },
});

/** Internal (admin-gated): one page of an edition's delivery rows, counted for the tracking guard. */
export const inactiveEditionStatsPage = internalQuery({
  args: {
    editionId: v.id('newsletterEditions'),
    cursor: v.union(v.string(), v.null()),
    runId: v.optional(v.id('scheduledInactiveRuns')),
  },
  handler: async (ctx, { editionId, cursor, runId }) => {
    await requireAdminOrInactiveRun(ctx, runId);
    const page = await ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_edition_email', (q) => q.eq('editionId', editionId))
      .paginate({ cursor, numItems: INACTIVE_STATS_PAGE_SIZE });
    let accepted = 0;
    let confirmed = 0;
    let reported = 0;
    let opened = 0;
    let clicked = 0;
    for (const token of page.page) {
      if (deliveredForRule(token, false)) accepted += 1;
      if (deliveredForRule(token, true)) confirmed += 1;
      // Any `email.delivered` event, even on a delivery that later bounced: Resend reports deliveries here.
      if (token.deliveryConfirmedAt !== undefined) reported += 1;
      if (token.openedAt !== undefined) opened += 1;
      if (token.clickedAt !== undefined) clicked += 1;
    }
    return { accepted, confirmed, reported, opened, clicked, continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Internal (admin-gated): one page of the rule. A consented, unsuppressed
 * subscriber delivered at least one of the editions, with no open and no
 * click on any, no career diagnostic since `engagedSince` and no Pro
 * purchase, is a match; with `markAt`, an unmarked match gets
 * `campaignInactiveAt`. Nothing else on the row changes, and a marked row is
 * never written again.
 */
export const inactivePage = internalMutation({
  args: {
    editions: v.array(v.object({ id: v.id('newsletterEditions'), requireConfirmed: v.boolean() })),
    engagedSince: v.union(v.number(), v.null()),
    cursor: v.union(v.string(), v.null()),
    markAt: v.optional(v.number()),
    runId: v.optional(v.id('scheduledInactiveRuns')),
  },
  handler: async (ctx, { editions, engagedSince, cursor, markAt, runId }) => {
    await requireAdminOrInactiveRun(ctx, runId);
    const page = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_status', (q) => q.eq('status', 'active'))
      .paginate({ cursor, numItems: INACTIVE_PAGE_SIZE });
    const counts = emptyInactiveCounts();
    for (const subscriber of page.page) {
      counts.active += 1;
      if (!inAudience(subscriber)) continue;
      counts.consented += 1;
      const email = subscriber.email.toLowerCase();
      let delivered = false;
      let engaged = false;
      for (const { id, requireConfirmed } of editions) {
        const token = await ctx.db
          .query('newsletterUnsubscribeTokens')
          .withIndex('by_edition_email', (q) => q.eq('editionId', id).eq('email', email))
          .first();
        if (!token) continue;
        if (token.openedAt !== undefined || token.clickedAt !== undefined) engaged = true;
        if (deliveredForRule(token, requireConfirmed)) delivered = true;
      }
      // Engagement outside the emails' tracking: only looked up for who would otherwise match.
      if (!engaged && delivered) {
        engaged =
          (engagedSince !== null && (await diagnosticSince(ctx.db, email, engagedSince))) ||
          (await isProBuyer(ctx.db, email));
      }
      if (engaged) counts.engaged += 1;
      else if (!delivered) counts.notReached += 1;
      else {
        counts.inactive += 1;
        if (subscriber.campaignInactiveAt !== undefined) counts.alreadyMarked += 1;
        else if (markAt !== undefined) {
          await ctx.db.patch(subscriber._id, { campaignInactiveAt: markAt });
          counts.marked += 1;
        }
      }
    }
    return { counts, continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

/** Whether this address submitted a career diagnostic at or after `since`. */
async function diagnosticSince(db: GenericDatabaseReader<DataModel>, email: string, since: number): Promise<boolean> {
  const latest = await db
    .query('careerDiagnosticLeads')
    .withIndex('by_email', (q) => q.eq('email', normalizeEmail(email)))
    .order('desc')
    .first();
  return latest !== null && latest.createdAt >= since;
}

async function editionStatsFor(
  ctx: ActionCtx,
  editionId: Id<'newsletterEditions'>,
  runId: Id<'scheduledInactiveRuns'> | undefined,
) {
  const total = { accepted: 0, confirmed: 0, reported: 0, opened: 0, clicked: 0 };
  let cursor: string | null = null;
  for (let page = 0; page < INACTIVE_STATS_MAX_PAGES; page++) {
    const result: typeof total & { continueCursor: string; isDone: boolean } = await ctx.runQuery(
      internal.newsletterCampaign.inactiveEditionStatsPage,
      { editionId, cursor, runId },
    );
    total.accepted += result.accepted;
    total.confirmed += result.confirmed;
    total.reported += result.reported;
    total.opened += result.opened;
    total.clicked += result.clicked;
    if (result.isDone) return total;
    cursor = result.continueCursor;
  }
  throw new Error(`More than ${INACTIVE_STATS_MAX_PAGES * INACTIVE_STATS_PAGE_SIZE} deliveries in one edition`);
}

async function runInactivePass(
  ctx: ActionCtx,
  editions: EditionRule[],
  engagedSince: number | null,
  markAt: number | undefined,
  runId?: Id<'scheduledInactiveRuns'>,
): Promise<InactiveCounts> {
  const total = emptyInactiveCounts();
  let cursor: string | null = null;
  for (let page = 0; page < INACTIVE_MAX_PAGES; page++) {
    const result: { counts: InactiveCounts; continueCursor: string; isDone: boolean } = await ctx.runMutation(
      internal.newsletterCampaign.inactivePage,
      { editions, engagedSince, cursor, markAt, runId },
    );
    for (const key of Object.keys(total) as Array<keyof InactiveCounts>) total[key] += result.counts[key];
    if (result.isDone) return total;
    cursor = result.continueCursor;
  }
  throw new Error(
    `More than ${INACTIVE_MAX_PAGES * INACTIVE_PAGE_SIZE} active subscribers: the rule cannot read them all`,
  );
}

/** Outcome of one inactive run (dry or real). */
type InactiveRunResult = InactiveCounts & {
  dryRun: boolean;
  editions: InactiveEditionStats[];
  wouldRefuse?: InactiveRefusal[] | null;
  markedAt?: number;
};
type InactiveRunArgs = {
  editionIds: Id<'newsletterEditions'>[];
  dryRun: boolean;
  openTrackingCheckedEditionIds?: Id<'newsletterEditions'>[];
  /** Set by the scheduled run: authorizes the internal reads and writes instead of an admin identity. */
  runId?: Id<'scheduledInactiveRuns'>;
  /** Called with the run id before the first write (the scheduled run stores it, to undo a cut run). */
  onMarkedAt?: (markedAt: number) => Promise<void>;
};
const inactiveRunArgs = {
  editionIds: v.array(v.id('newsletterEditions')),
  dryRun: v.boolean(),
  /** Editions flagged `opensMaybeOff` whose open tracking the admin checked was on in Resend; only these are waived. */
  openTrackingCheckedEditionIds: v.optional(v.array(v.id('newsletterEditions'))),
};

/** The rule itself, shared by the admin action and the scheduled run (callers check access). */
async function runCampaignInactive(
  ctx: ActionCtx,
  { editionIds, dryRun, openTrackingCheckedEditionIds, runId, onMarkedAt }: InactiveRunArgs,
): Promise<InactiveRunResult> {
  const { campaignStart }: { campaignStart: number | null } = await ctx.runQuery(
    internal.newsletterCampaign.checkInactiveEditions,
    { editionIds, runId },
  );
  const rules: EditionRule[] = [];
  const editions: InactiveEditionStats[] = [];
  for (const id of editionIds) {
    const stats = await editionStatsFor(ctx, id, runId);
    // Resend reports `email.delivered` for this edition: only a confirmed delivery counts.
    const requireConfirmed = stats.reported > 0;
    rules.push({ id, requireConfirmed });
    const delivered = requireConfirmed ? stats.confirmed : stats.accepted;
    editions.push({
      id,
      delivered,
      opened: stats.opened,
      clicked: stats.clicked,
      // A click also sets `openedAt`, so open tracking off with click tracking on still has opens.
      opensMaybeOff: delivered > 0 && stats.opened <= stats.clicked,
    });
  }
  // The guards run on the per-edition stats, before any subscriber is read.
  const refusals = inactiveRefusals(editions, new Set(openTrackingCheckedEditionIds ?? []));
  if (dryRun) {
    const counted = await runInactivePass(ctx, rules, campaignStart, undefined, runId);
    return { ...counted, dryRun, editions, wouldRefuse: refusals.length ? refusals : null };
  }
  // Coded ConvexErrors: production redacts a plain Error's message, never ConvexError data.
  // `code` and `editionIds` are the first refusal; `refusals` lists them all.
  if (refusals.length > 0) {
    const [first] = refusals;
    throw new ConvexError({ ...first, refusals, message: refusals.map((r) => REFUSAL_MESSAGES[r.code]).join(' ') });
  }
  const markedAt = Date.now();
  // Logged before any write: the run id is in the logs even if the caller never sees the result.
  console.info(`markCampaignInactive run markedAt=${markedAt} editions=${editionIds.length}`);
  if (onMarkedAt) await onMarkedAt(markedAt);
  try {
    const result = await runInactivePass(ctx, rules, campaignStart, markedAt, runId);
    return { ...result, dryRun, editions, markedAt };
  } catch (error) {
    // Pages already written keep their marks: the run id lets the admin undo them.
    console.error(`markCampaignInactive run markedAt=${markedAt} stopped:`, describeError(error));
    throw new ConvexError({
      code: 'INACTIVE_PARTIAL',
      markedAt,
      message: 'La marca se cortó a medias: deshazla con unmarkCampaignInactive y este markedAt, o repítela',
    });
  }
}

/**
 * Admin: mark as campaign-inactive the consented subscribers who were
 * delivered at least one of `editionIds` and engaged in none of them: no open,
 * no click (Resend webhook), no career diagnostic since the campaign started
 * (the earliest send among the editions) and no Pro purchase. Later editions
 * leave them out with `audience.excludeCampaignInactive`. It never
 * unsubscribes anyone, never touches consent, and is idempotent (a marked row
 * stays as it is; a run cut short is finished by running it again). `dryRun`
 * only counts. Per edition it reports deliveries, opens and clicks; a real
 * run refuses when any edition with deliveries has no open and no click
 * (its tracking was off: its readers would look inactive). Returns counts
 * only, and on a real run `markedAt`, the run's id for
 * `unmarkCampaignInactive`.
 */
export const markCampaignInactive = action({
  args: inactiveRunArgs,
  handler: async (ctx, args): Promise<InactiveRunResult> => {
    await requireAdminAccess(ctx);
    return runCampaignInactive(ctx, { ...args, runId: undefined });
  },
});

/**
 * Admin: leave a real inactive run scheduled in Convex for `runAt` (no
 * person or machine needed then). The same gates apply at that moment; the
 * result, or why it refused, is emailed through the ops alert path
 * (`RESEND_ALERT_*`). Returns the scheduled job id for `cancelScheduledInactiveRun`.
 */
export const scheduleInactiveRun = mutation({
  args: {
    editionIds: v.array(v.id('newsletterEditions')),
    openTrackingCheckedEditionIds: v.optional(v.array(v.id('newsletterEditions'))),
    runAt: v.number(),
  },
  handler: async (
    ctx,
    { editionIds, openTrackingCheckedEditionIds, runAt },
  ): Promise<{ jobId: Id<'_scheduled_functions'>; runId: Id<'scheduledInactiveRuns'>; runAt: number }> => {
    await requireAdmin(ctx);
    if (!Number.isFinite(runAt) || runAt <= Date.now()) throw new Error('runAt debe ser un instante futuro');
    if (editionIds.length === 0 || editionIds.length > INACTIVE_MAX_EDITIONS) {
      throw new Error(`Entre 1 y ${INACTIVE_MAX_EDITIONS} ediciones`);
    }
    if (new Set(editionIds).size !== editionIds.length) throw new Error('Ediciones repetidas');
    if ((openTrackingCheckedEditionIds ?? []).some((id) => !editionIds.includes(id))) {
      throw new Error('openTrackingCheckedEditionIds debe estar dentro de editionIds');
    }
    for (const id of editionIds) if (!(await ctx.db.get(id))) throw new Error('Edition not found');
    const runId = await ctx.db.insert('scheduledInactiveRuns', {
      editionIds,
      openTrackingCheckedEditionIds,
      runAt,
      status: 'pending',
      createdAt: Date.now(),
    });
    const jobId: Id<'_scheduled_functions'> = await ctx.scheduler.runAt(
      runAt,
      internal.newsletterCampaign.runScheduledInactive,
      { runId },
    );
    // The watchdog reports a run that never finished (killed, timed out) or whose email did not go.
    await ctx.scheduler.runAt(runAt + INACTIVE_WATCHDOG_MS, internal.newsletterCampaign.watchScheduledInactive, {
      runId,
    });
    await ctx.db.patch(runId, { jobId });
    return { jobId, runId, runAt };
  },
});

/** Admin: cancel a run left by `scheduleInactiveRun` before it starts. */
export const cancelScheduledInactiveRun = mutation({
  args: { runId: v.id('scheduledInactiveRuns') },
  handler: async (ctx, { runId }) => {
    await requireAdmin(ctx);
    const run = await ctx.db.get(runId);
    if (!run) throw new Error('No es una marca programada');
    if (run.status !== 'pending') throw new Error('La marca ya empezó o terminó');
    if (run.jobId) await ctx.scheduler.cancel(run.jobId);
    await ctx.db.patch(runId, { status: 'cancelled' });
    return { success: true };
  },
});

/** Internal (scheduled by `scheduleInactiveRun`): the real run, then an email with its outcome. */
export const runScheduledInactive = internalAction({
  args: { runId: v.id('scheduledInactiveRuns') },
  handler: async (ctx, { runId }): Promise<{ outcome: InactiveRunOutcome | 'skipped' }> => {
    const run: Doc<'scheduledInactiveRuns'> | null = await ctx.runMutation(
      internal.newsletterCampaign.updateScheduledInactiveRun,
      { runId, from: ['pending'], patch: { status: 'running', startedAt: Date.now() } },
    );
    if (!run) return { outcome: 'skipped' };
    let message: { subject: string; text: string };
    let outcome: InactiveRunOutcome;
    try {
      const result = await runCampaignInactive(ctx, {
        editionIds: run.editionIds,
        dryRun: false,
        openTrackingCheckedEditionIds: run.openTrackingCheckedEditionIds,
        runId,
        onMarkedAt: async (markedAt) => {
          await ctx.runMutation(internal.newsletterCampaign.updateScheduledInactiveRun, {
            runId,
            from: ['running'],
            patch: { markedAt },
          });
        },
      });
      outcome = 'done';
      message = inactiveRunMessage({ result });
    } catch (error) {
      const data =
        error instanceof ConvexError ? (error.data as { code?: string; message?: string; markedAt?: number }) : null;
      outcome = data?.code === 'INACTIVE_PARTIAL' ? 'partial' : 'refused';
      console.error('[runScheduledInactive] not applied:', describeError(error));
      message = inactiveRunMessage({ refusal: data ?? { message: 'Error inesperado (ver logs de Convex)' } });
    }
    const notified = await sendOpsEmail(runtimeEnv(), message);
    await ctx.runMutation(internal.newsletterCampaign.updateScheduledInactiveRun, {
      runId,
      from: ['running'],
      patch: { status: outcome, notified, subject: message.subject, text: message.text, updatedAt: Date.now() },
    });
    return { outcome };
  },
});

type InactiveRunOutcome = 'done' | 'partial' | 'refused';

/**
 * Internal (scheduled 20 min after the run): a run still pending or running
 * never finished (killed, timed out): it becomes `failed` and the owner is
 * told, with the `markedAt` if marks may have been written. A finished run
 * whose email did not go gets it again.
 */
export const watchScheduledInactive = internalAction({
  args: { runId: v.id('scheduledInactiveRuns') },
  handler: async (ctx, { runId }): Promise<{ action: 'none' | 'failed' | 'renotified' }> => {
    const failed: Doc<'scheduledInactiveRuns'> | null = await ctx.runMutation(
      internal.newsletterCampaign.updateScheduledInactiveRun,
      { runId, from: ['pending', 'running'], patch: { status: 'failed', updatedAt: Date.now() } },
    );
    if (failed) {
      const message = {
        subject: '[TOPTECH] Regla de inactivos: no terminó',
        text:
          'La regla de inactivos programada no terminó (se cortó o no llegó a arrancar).\n\n' +
          (failed.markedAt
            ? `Pudo marcar a parte de la lista: deshazlo con unmarkCampaignInactive y markedAt=${failed.markedAt}, o repítela.\n\n`
            : 'No llegó a marcar a nadie.\n\n') +
          'Sin la marca completa, V2 y siguientes van a toda la lista activa.',
      };
      const notified = await sendOpsEmail(runtimeEnv(), message);
      await ctx.runMutation(internal.newsletterCampaign.updateScheduledInactiveRun, {
        runId,
        from: ['failed'],
        patch: { notified, subject: message.subject, text: message.text },
      });
      return { action: 'failed' };
    }
    const run: Doc<'scheduledInactiveRuns'> | null = await ctx.runQuery(
      internal.newsletterCampaign.getScheduledInactiveRun,
      { runId },
    );
    if (run && run.status !== 'cancelled' && run.notified === false && run.subject && run.text) {
      const notified = await sendOpsEmail(runtimeEnv(), { subject: run.subject, text: run.text });
      await ctx.runMutation(internal.newsletterCampaign.updateScheduledInactiveRun, {
        runId,
        from: [run.status],
        patch: { notified },
      });
      return { action: 'renotified' };
    }
    return { action: 'none' };
  },
});

const runStatusValidator = v.union(
  v.literal('pending'),
  v.literal('running'),
  v.literal('done'),
  v.literal('partial'),
  v.literal('refused'),
  v.literal('failed'),
  v.literal('cancelled'),
);

/** Internal: patch a scheduled run only while it is in one of `from`; null otherwise. */
export const updateScheduledInactiveRun = internalMutation({
  args: {
    runId: v.id('scheduledInactiveRuns'),
    from: v.array(runStatusValidator),
    patch: v.object({
      status: v.optional(runStatusValidator),
      startedAt: v.optional(v.number()),
      markedAt: v.optional(v.number()),
      notified: v.optional(v.boolean()),
      subject: v.optional(v.string()),
      text: v.optional(v.string()),
      updatedAt: v.optional(v.number()),
    }),
  },
  handler: async (ctx, { runId, from, patch }) => {
    const run = await ctx.db.get(runId);
    if (!run || !from.includes(run.status)) return null;
    await ctx.db.patch(runId, patch);
    return { ...run, ...patch };
  },
});

/** Internal: one scheduled run. */
export const getScheduledInactiveRun = internalQuery({
  args: { runId: v.id('scheduledInactiveRuns') },
  handler: async (ctx, { runId }) => ctx.db.get(runId),
});

export function inactiveRunMessage(
  input: { result: InactiveRunResult } | { refusal: { code?: string; message?: string; markedAt?: number } },
): { subject: string; text: string } {
  if ('result' in input) {
    const { result } = input;
    const perEdition = result.editions
      .map((e) => `- ${e.id}: ${e.delivered} entregados, ${e.opened} aperturas, ${e.clicked} clics`)
      .join('\n');
    return {
      subject: `[TOPTECH] Regla de inactivos aplicada: ${result.marked} marcados`,
      text:
        `La regla de inactivos programada se ha aplicado.\n\n` +
        `Marcados: ${result.marked} · ya marcados: ${result.alreadyMarked} · con interacción: ${result.engaged}.\n\n` +
        `Por edición:\n${perEdition}\n\n` +
        `Para deshacerla: newsletterCampaign:unmarkCampaignInactive con markedAt=${result.markedAt}.`,
    };
  }
  const { refusal } = input;
  if (refusal.code === 'INACTIVE_PARTIAL') {
    return {
      subject: '[TOPTECH] Regla de inactivos aplicada A MEDIAS',
      text:
        'La regla de inactivos programada se cortó a medias: marcó a parte de la lista.\n\n' +
        `Deshazla con unmarkCampaignInactive y markedAt=${refusal.markedAt}, o repítela con markCampaignInactive.`,
    };
  }
  return {
    subject: '[TOPTECH] Regla de inactivos NO aplicada',
    text:
      `La regla de inactivos programada no se ha aplicado (${refusal.code ?? 'error'}).\n\n${refusal.message ?? ''}\n\n` +
      'Sin la marca, V2 y siguientes van a toda la lista activa.',
  };
}

export type InactiveRefusal = {
  code: 'TRACKING_OFF' | 'OPEN_TRACKING_UNCHECKED';
  editionIds: Id<'newsletterEditions'>[];
};

const REFUSAL_MESSAGES: Record<InactiveRefusal['code'], string> = {
  TRACKING_OFF:
    'Una edición con entregas no tiene ninguna apertura ni clic: ¿estaba activo el tracking de Resend y el webhook?',
  OPEN_TRACKING_UNCHECKED:
    'Estas ediciones no tienen más aperturas que clics: comprueba en Resend que el tracking de aperturas estaba activo y pásalas en openTrackingCheckedEditionIds',
};

/**
 * Everything a real run would refuse, from the per-edition stats alone:
 * editions with deliveries and no open or click (always), and editions flagged
 * `opensMaybeOff` that the admin did not list as checked.
 */
function inactiveRefusals(
  editions: InactiveEditionStats[],
  checked: ReadonlySet<Id<'newsletterEditions'>>,
): InactiveRefusal[] {
  const refusals: InactiveRefusal[] = [];
  const untracked = editions.filter(
    (edition) => edition.delivered > 0 && edition.opened === 0 && edition.clicked === 0,
  );
  if (untracked.length > 0) refusals.push({ code: 'TRACKING_OFF', editionIds: untracked.map((edition) => edition.id) });
  const silent = new Set(untracked.map((edition) => edition.id));
  // An untracked edition is flagged too; it is reported once, as TRACKING_OFF.
  const unchecked = editions.filter(
    (edition) => edition.opensMaybeOff && !silent.has(edition.id) && !checked.has(edition.id),
  );
  if (unchecked.length > 0) {
    refusals.push({ code: 'OPEN_TRACKING_UNCHECKED', editionIds: unchecked.map((edition) => edition.id) });
  }
  return refusals;
}

/**
 * Internal (scheduled by the Resend webhook, `lib/deliveryEvents.ts`): a later
 * open or real click on an edition clears the subscriber's
 * `campaignInactiveAt`. Re-reads the row; a row with legacy casing is found by
 * a bounded scan here, never in the webhook's own mutation.
 */
export const clearInactiveForDelivery = internalMutation({
  args: { tokenId: v.id('newsletterUnsubscribeTokens') },
  handler: async (ctx, { tokenId }) => {
    const delivery = await ctx.db.get(tokenId);
    // Self-sufficient: only a campaign delivery with a recorded open or click clears the mark.
    if (
      !delivery ||
      delivery.editionId === undefined ||
      (delivery.openedAt === undefined && delivery.clickedAt === undefined)
    ) {
      return { cleared: false };
    }
    const subscriber = await subscriberForDelivery(ctx.db, delivery, { scanLegacy: true });
    if (subscriber?.campaignInactiveAt === undefined) return { cleared: false };
    await ctx.db.patch(subscriber._id, { campaignInactiveAt: undefined });
    return { cleared: true };
  },
});

/**
 * Admin: undo campaign-inactive marks, by the `markedAt` a run returned or by
 * subscriber ids. Dry run unless `dryRun: false`. Clears only
 * `campaignInactiveAt`; at most 500 rows a call (`more`: call again).
 */
export const unmarkCampaignInactive = mutation({
  args: {
    markedAt: v.optional(v.number()),
    subscriberIds: v.optional(v.array(v.id('newsletterSubscribers'))),
    emails: v.optional(v.array(v.string())),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { markedAt, subscriberIds, emails, dryRun }) => {
    await requireAdmin(ctx);
    const isDry = dryRun !== false;
    const selectors = [markedAt, subscriberIds, emails].filter((selector) => selector !== undefined);
    if (selectors.length !== 1) throw new Error('Indica markedAt, subscriberIds o emails (solo uno)');
    let rows: Doc<'newsletterSubscribers'>[] = [];
    let more = false;
    let notFound: number | undefined;
    let incomplete: boolean | undefined;
    if (markedAt !== undefined) {
      const found = await ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_campaignInactiveAt', (q) => q.eq('campaignInactiveAt', markedAt))
        .take(UNMARK_BATCH + 1);
      more = found.length > UNMARK_BATCH;
      rows = found.slice(0, UNMARK_BATCH);
    } else if (subscriberIds !== undefined) {
      if (subscriberIds.length > UNMARK_BATCH) throw new Error(`Como mucho ${UNMARK_BATCH} suscriptores por llamada`);
      for (const id of new Set(subscriberIds)) {
        const row = await ctx.db.get(id);
        if (row) rows.push(row);
      }
    } else if (emails !== undefined) {
      if (emails.length > UNMARK_BATCH) throw new Error(`Como mucho ${UNMARK_BATCH} emails por llamada`);
      const wanted = new Set(emails.map((email) => normalizeEmail(email)));
      const byId = new Map<Id<'newsletterSubscribers'>, Doc<'newsletterSubscribers'>>();
      const missing = new Set<string>();
      // Addresses with rows, none of them marked (not "not found").
      const found = new Set<string>();
      let indexTruncated = false;
      for (const email of wanted) {
        // Streamed, keeping only rows still marked: cleared ones drop out, so the next call makes
        // progress. Reads at most LEGACY_SCAN_LIMIT rows per address; past that it reports incomplete.
        let seen = 0;
        let marked = 0;
        for await (const row of ctx.db
          .query('newsletterSubscribers')
          .withIndex('by_email', (q) => q.eq('email', email))) {
          seen += 1;
          if (row.campaignInactiveAt !== undefined) {
            byId.set(row._id, row);
            marked += 1;
          }
          if (marked > UNMARK_BATCH) {
            more = true;
            break;
          }
          if (seen > LEGACY_SCAN_LIMIT) {
            // Another call would read the same unmarked rows again: report it, never «call again».
            indexTruncated = true;
            break;
          }
        }
        if (seen === 0) missing.add(email);
        else if (marked === 0) found.add(email);
      }
      // Only addresses the index did not find: rows written before emails were normalized keep their casing.
      incomplete = indexTruncated;
      if (missing.size > 0) {
        const legacy = await legacyRowsFor(ctx.db, missing, LEGACY_SCAN_LIMIT);
        incomplete = indexTruncated || legacy.incomplete;
        for (const row of legacy.rows) byId.set(row._id, row);
      }
      rows = [...byId.values()];
      for (const row of rows) found.add(normalizeEmail(row.email));
      notFound = [...wanted].filter((email) => !found.has(email)).length;
    }
    rows = rows.filter((row) => row.campaignInactiveAt !== undefined);
    if (rows.length > UNMARK_BATCH) {
      more = true;
      rows = rows.slice(0, UNMARK_BATCH);
    }
    if (!isDry) for (const row of rows) await ctx.db.patch(row._id, { campaignInactiveAt: undefined });
    return {
      dryRun: isDry,
      matched: rows.length,
      cleared: isDry ? 0 : rows.length,
      more,
      // Emails only: how many of the given addresses have no subscriber row at all.
      ...(notFound !== undefined ? { notFound } : {}),
      // Emails only: a scan hit its limit (legacy casing, or one address with more indexed rows than it
      // reads), so a marked row may have been missed: undo it by id.
      ...(incomplete !== undefined ? { incomplete } : {}),
    };
  },
});
