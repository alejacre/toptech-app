import { mutation, query, internalMutation, internalAction, internalQuery } from './_generated/server';
import type { ActionCtx, MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { requireAdmin } from './lib/authHelpers';
import { unescapeHtml } from './lib/html';
import { UNSUBSCRIBE_TOKEN_TTL_MS } from './lib/unsubscribeTokens';
import {
  audienceSegmentOf,
  audienceSegmentValidator,
  cancelPendingConfirmations,
  hasMarketingConsent,
  inAudience,
  type AudienceSegment,
} from './lib/newsletterAudience';
import {
  audienceChanged,
  editionAudienceValidator,
  firstFailedStep,
  isProBuyer,
  normalizeEditionAudience,
  storedNameFor,
  diagnosticProfileFor,
  validateCampaignAudience,
  type EditionAudience,
  splitKeyEditions,
  type SplitContext,
} from './lib/campaignAudience';
import { extraLineApplies, firstNameOf, type PlainContent } from './lib/plainEmail';
import { applyParkedEvents } from './lib/deliveryEvents';
import { optOutOfJobSearchReminders } from './lib/jobSearchOptOut';
import { followUpCutoff } from './lib/diagnosticFollowUp';

// ============================================
// Content validation and storage format
// ============================================

/**
 * Validate URL format (must be https or relative)
 */
function isValidUrl(url: string): boolean {
  if (url.startsWith('/')) return true; // relative URLs are OK
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Validate edition content. Text and URLs are stored as typed
 * (`contentFormat: 'raw'`); `sendNewsletter.ts` escapes them when it renders
 * the email, and the admin preview is React, which escapes too.
 */
function validateEditionContent(args: {
  title?: string;
  previewText?: string;
  featuredResource?: { url: string };
  ctaSection?: { url: string };
}) {
  if (args.featuredResource && !isValidUrl(args.featuredResource.url)) {
    throw new Error('URL del recurso destacado no es válida');
  }
  if (args.ctaSection && !isValidUrl(args.ctaSection.url)) {
    throw new Error('URL del CTA no es válida');
  }
  if (args.title && args.title.length > 200) {
    throw new Error('El título no puede superar los 200 caracteres');
  }
  if (args.previewText && args.previewText.length > 150) {
    throw new Error('El preview text no puede superar los 150 caracteres');
  }
}

/**
 * Editions written before `contentFormat: 'raw'` hold HTML-escaped text,
 * escaped once more on every save (the editor sent back what it read), and
 * URLs escaped by every `update`. Decode until nothing changes, so each field
 * is back to what the admin typed; bounded in case of a pathological value.
 */
function decodeLegacy(value: string): string {
  let current = value;
  for (let i = 0; i < 10; i++) {
    const next = unescapeHtml(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

const EDITION_CONTENT_KEYS = [
  'title',
  'previewText',
  'tipOfTheWeek',
  'featuredResource',
  'motivationalQuote',
  'communityHighlight',
  'ctaSection',
] as const;
type EditionContent = Pick<Doc<'newsletterEditions'>, (typeof EDITION_CONTENT_KEYS)[number]>;

function decodeValue<V>(value: V): V {
  if (typeof value === 'string') return decodeLegacy(value) as V;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeValue(v)])) as V;
  }
  return value;
}

/** An edition with its content as typed, whatever format it was stored in. */
function readEdition<E extends Doc<'newsletterEditions'>>(edition: E): E {
  if (edition.contentFormat === 'raw') return edition;
  const decoded: Partial<EditionContent> = {};
  for (const key of EDITION_CONTENT_KEYS) {
    if (edition[key] !== undefined) Object.assign(decoded, { [key]: decodeValue(edition[key]) });
  }
  return { ...edition, ...decoded, contentFormat: 'raw' };
}

function pickContent(edition: Doc<'newsletterEditions'>): EditionContent {
  const { title, previewText, tipOfTheWeek, featuredResource, motivationalQuote, communityHighlight, ctaSection } =
    edition;
  return { title, previewText, tipOfTheWeek, featuredResource, motivationalQuote, communityHighlight, ctaSection };
}

// ============================================
// Shared validators for edition content
// ============================================
const tipOfTheWeekValidator = v.object({
  title: v.string(),
  content: v.string(),
});

const featuredResourceValidator = v.object({
  title: v.string(),
  description: v.string(),
  url: v.string(),
  type: v.union(v.literal('template'), v.literal('guide'), v.literal('tool')),
});

const motivationalQuoteValidator = v.object({
  quote: v.string(),
  author: v.string(),
});

const communityHighlightValidator = v.optional(
  v.object({
    content: v.string(),
  }),
);

/** In an update, `null` removes the optional section; left out keeps it. */
const clearableCommunityHighlightValidator = v.optional(v.union(v.null(), v.object({ content: v.string() })));

/**
 * An empty segment list with no campaign filter is stored as no audience:
 * everyone with consent. Campaign filters: convex/lib/campaignAudience.ts.
 */
export const audienceValidator = v.optional(editionAudienceValidator);

/** Validate, check the referenced editions exist, and normalize an audience before it is stored. */
export async function checkedAudience(
  ctx: MutationCtx,
  audience: EditionAudience | undefined,
  selfId?: Id<'newsletterEditions'>,
): Promise<EditionAudience | undefined> {
  validateCampaignAudience(audience);
  for (const id of audience?.receivedEditionIds ?? []) {
    if (!(await ctx.db.get(id))) throw new Error('receivedEditionIds: edición no encontrada');
  }
  for (const id of audience?.excludeReceivedEditionIds ?? []) {
    if (id === selfId) throw new Error('excludeReceivedEditionIds no puede incluir la propia edición');
    if (!(await ctx.db.get(id))) throw new Error('excludeReceivedEditionIds: edición no encontrada');
  }
  return normalizeEditionAudience(audience);
}

export { audienceChanged };

const ctaSectionFields = {
  title: v.string(),
  buttonText: v.string(),
  url: v.string(),
};
const ctaSectionValidator = v.optional(v.object(ctaSectionFields));
/** In an update, `null` removes the call to action; left out keeps it. */
const clearableCtaSectionValidator = v.optional(v.union(v.null(), v.object(ctaSectionFields)));

/**
 * The `editionNumber` of plain campaign editions: they are not Career Drop
 * issues, so the next template edition keeps "Career Drop #N+1".
 */
export const PLAIN_EDITION_NUMBER = 0;

/**
 * Get the next edition number (auto-increment).
 */
export const getNextEditionNumber = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const latest = await ctx.db.query('newsletterEditions').withIndex('by_edition').order('desc').first();

    return (latest?.editionNumber ?? 0) + 1;
  },
});

/**
 * Create a new newsletter edition (draft).
 */
export const create = mutation({
  args: {
    title: v.string(),
    previewText: v.string(),
    tipOfTheWeek: tipOfTheWeekValidator,
    featuredResource: featuredResourceValidator,
    motivationalQuote: motivationalQuoteValidator,
    communityHighlight: communityHighlightValidator,
    ctaSection: ctaSectionValidator,
    audience: audienceValidator,
  },
  handler: async (ctx, { audience, ...args }) => {
    await requireAdmin(ctx);
    validateEditionContent(args);
    refuseCampaignFilters(audience);

    const latest = await ctx.db.query('newsletterEditions').withIndex('by_edition').order('desc').first();

    const editionNumber = (latest?.editionNumber ?? 0) + 1;
    const now = Date.now();

    const id = await ctx.db.insert('newsletterEditions', {
      editionNumber,
      ...args,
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
 * Career Drop template editions take only diagnostic segments: the campaign
 * filters (A/B split, received editions, diagnostic, Pro buyers) are for plain
 * campaign editions, whose sends and counts are built around them.
 */
function refuseCampaignFilters(audience: EditionAudience | undefined): void {
  if (!audience) return;
  if (
    audience.split ||
    audience.receivedEditionIds?.length ||
    audience.excludeReceivedEditionIds?.length ||
    audience.withoutDiagnostic ||
    audience.excludeProBuyers ||
    audience.excludeCampaignInactive
  ) {
    throw new Error('Campaign filters are only for plain editions; a Career Drop edition takes segments only');
  }
}

/** Throws unless the edition's content and audience may still change. */
export function assertEditable(edition: Doc<'newsletterEditions'>): void {
  // A plain campaign email is sent with one idempotency key per recipient and
  // no content hash: once a send has claimed it, every retry must send the
  // same bytes, so content and audience are frozen (duplicate it instead).
  if (edition.kind === 'plain' && edition.firstClaimedAt !== undefined) {
    throw new Error(
      'Cannot edit a plain edition a send has already started; retry it with sendNow (a copy would need a new audience)',
    );
  }
  if (edition.status === 'sent') {
    throw new Error('Cannot edit a sent edition');
  }
  if (edition.status === 'sending') {
    throw new Error('Cannot edit an edition that is being sent');
  }
  // A failed send already reached some people: the rest must get the same
  // edition, so its content and audience are frozen (duplicate it instead).
  if ((edition.recipientCount ?? 0) + (edition.skippedCount ?? 0) > 0) {
    throw new Error('Cannot edit an edition already delivered to some subscribers; duplicate it instead');
  }
}

/**
 * Update an existing edition (only if draft or scheduled).
 */
export const update = mutation({
  args: {
    id: v.id('newsletterEditions'),
    title: v.optional(v.string()),
    previewText: v.optional(v.string()),
    tipOfTheWeek: v.optional(tipOfTheWeekValidator),
    featuredResource: v.optional(featuredResourceValidator),
    motivationalQuote: v.optional(motivationalQuoteValidator),
    communityHighlight: clearableCommunityHighlightValidator,
    ctaSection: clearableCtaSectionValidator,
    audience: audienceValidator,
  },
  handler: async (ctx, { id, audience, ...updates }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) {
      throw new Error('Edition not found');
    }
    assertEditable(edition);
    if (edition.kind === 'plain') {
      throw new Error('This is a plain edition: update it with newsletterCampaign.updatePlain');
    }
    refuseCampaignFilters(audience);

    validateEditionContent({ ...updates, ctaSection: updates.ctaSection ?? undefined });

    // Text is stored as typed. A legacy (escaped) edition is converted whole,
    // so the fields not in this update are not left escaped next to raw ones.
    const patch: Partial<Doc<'newsletterEditions'>> = {
      ...(edition.contentFormat === 'raw' ? {} : pickContent(readEdition(edition))),
      contentFormat: 'raw',
      updatedAt: Date.now(),
    };
    if (audience !== undefined) {
      const next = await checkedAudience(ctx, audience, id);
      // A new audience is a new split: it freezes again when scheduled. The same
      // audience saved again (the editor always sends it) keeps the freeze.
      if (audienceChanged(edition.audience, next)) {
        patch.audience = next;
        patch.splitFrozenAt = undefined;
      }
    }
    // Left out keeps the field; `null` removes it (a patch with `undefined` deletes).
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) Object.assign(patch, { [key]: value ?? undefined });
    }

    await ctx.db.patch(id, patch);
    return { success: true };
  },
});

/**
 * Get a single edition by ID.
 */
export const getById = query({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    return edition && readEdition(edition);
  },
});

/**
 * List all editions ordered by creation date.
 */
export const list = query({
  args: {
    status: v.optional(
      v.union(v.literal('draft'), v.literal('scheduled'), v.literal('sending'), v.literal('sent'), v.literal('failed')),
    ),
  },
  handler: async (ctx, { status }) => {
    await requireAdmin(ctx);
    let editions;

    if (status) {
      editions = await ctx.db
        .query('newsletterEditions')
        .withIndex('by_status', (q) => q.eq('status', status))
        .order('desc')
        .collect();
    } else {
      editions = await ctx.db.query('newsletterEditions').order('desc').collect();
    }

    return editions.map(readEdition);
  },
});

/**
 * Schedule an edition for sending.
 */
export const schedule = mutation({
  args: {
    id: v.id('newsletterEditions'),
    scheduledFor: v.number(),
  },
  handler: async (ctx, { id, scheduledFor }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) {
      throw new Error('Edition not found');
    }
    if (edition.status === 'sent') {
      throw new Error('Cannot schedule a sent edition');
    }
    if (edition.status === 'sending') {
      throw new Error('Cannot schedule an edition that is being sent');
    }
    if (edition.automation) {
      throw new Error('This edition is sent by an automation, one person at a time; it cannot be scheduled');
    }
    if (edition.abandonedAt !== undefined) throw new Error('This A/B arm was abandoned; it can never be sent');
    const splitBlock = await splitClaimBlocker(ctx, edition);
    // A rest may be queued behind arms that are already scheduled to go before
    // it (or are sending): at its time the claim waits for them (see
    // claimForSending), so the whole test can be set up in one go.
    if (
      splitBlock &&
      !(splitBlock.queueable && splitBlock.waitingFor !== undefined && splitBlock.waitingFor <= scheduledFor)
    ) {
      throw new Error(splitBlock.message);
    }
    if (!Number.isFinite(scheduledFor) || scheduledFor < Date.now()) {
      throw new Error('Scheduled time must be in the future');
    }

    // An A/B arm freezes now: it reaches only who has subscribed by this moment.
    const freezeSplit = edition.audience?.split && edition.splitFrozenAt === undefined;
    await ctx.db.patch(id, {
      status: 'scheduled',
      scheduledFor,
      ...(freezeSplit ? { splitFrozenAt: Date.now() } : {}),
      updatedAt: Date.now(),
    });

    return { success: true };
  },
});

/** Delivery tokens read per edition when looking for unresolved attempts: one per recipient. */
const UNRESOLVED_SCAN_LIMIT = 15_000;

/**
 * Whether a send of this edition called Resend for someone and never
 * recorded the answer (it may have reached them), leaving out tokens
 * `isIgnorable` accepts. More tokens than can be read counts as yes.
 */
export async function hasUnresolvedAttempts(
  ctx: Pick<QueryCtx, 'db'>,
  editionId: Id<'newsletterEditions'>,
  isIgnorable: (token: Doc<'newsletterUnsubscribeTokens'>) => Promise<boolean> = async () => false,
): Promise<boolean> {
  const tokens = await ctx.db
    .query('newsletterUnsubscribeTokens')
    .withIndex('by_edition_email', (q) => q.eq('editionId', editionId))
    .take(UNRESOLVED_SCAN_LIMIT + 1);
  if (tokens.length > UNRESOLVED_SCAN_LIMIT) return true;
  for (const token of tokens) {
    const unresolved =
      token.attemptedAt !== undefined && token.deliveredAt === undefined && token.skippedAt === undefined;
    if (unresolved && !(await isIgnorable(token))) return true;
  }
  return false;
}

/** Editions read to find references to one being deleted: far above the hand-written total. */
const REFERENCE_SCAN_LIMIT = 1000;

/**
 * Delete an edition.
 */
export const deleteEdition = mutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) {
      throw new Error('Edition not found');
    }
    if (edition.automation) {
      throw new Error('This edition belongs to the diagnostic follow-up automation; it cannot be deleted');
    }
    // Its delivery tokens are the record of who got it (A/B exclusions, E02).
    if ((edition.recipientCount ?? 0) + (edition.skippedCount ?? 0) > 0) {
      throw new Error('This edition already reached subscribers; it cannot be deleted');
    }
    if (edition.status === 'sending') throw new Error('This edition is being sent; it cannot be deleted');
    if (edition.kind === 'plain' && edition.firstClaimedAt !== undefined) {
      throw new Error('A send of this plain edition already started; it cannot be deleted');
    }
    if (await hasUnresolvedAttempts(ctx, id)) {
      throw new Error('This edition has sends whose answer was never recorded; it cannot be deleted');
    }
    const key = edition.audience?.split?.key;
    if (key && (await splitKeyEditions(ctx.db, key)).some((other) => other._id !== id)) {
      throw new Error('Other editions share this A/B test key; abandon this arm instead of deleting it');
    }
    const editions = await ctx.db.query('newsletterEditions').order('desc').take(REFERENCE_SCAN_LIMIT);
    if (
      editions.some(
        (other) =>
          other._id !== id &&
          (other.audience?.receivedEditionIds?.includes(id) || other.audience?.excludeReceivedEditionIds?.includes(id)),
      )
    ) {
      throw new Error('Another edition targets who received this one (receivedEditionIds); it cannot be deleted');
    }

    await ctx.db.delete(id);
    return { success: true };
  },
});

const SCHEDULED_EDITIONS_PER_RUN = 100;
/** A `sending` edition whose heartbeat (`updatedAt`) is this old was cut off; it may be claimed again. */
const SENDING_STALE_MS = 30 * 60 * 1000;

/**
 * Internal: Check for scheduled newsletters and trigger sending.
 * Called by cron every 5 minutes.
 */
export const checkScheduled = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    // Admins schedule a handful of editions at a time; the cap only keeps this
    // 5-minute cron bounded and sits far above any real queue.
    const due = await ctx.db
      .query('newsletterEditions')
      .withIndex('by_status', (q) => q.eq('status', 'scheduled'))
      .take(SCHEDULED_EDITIONS_PER_RUN);

    const toSend = due.filter((e) => e.scheduledFor && e.scheduledFor <= now);

    for (const edition of toSend) {
      // Schedule the send action
      await ctx.scheduler.runAfter(0, internal.newsletterEditions.sendEdition, { editionId: edition._id });
    }

    // A run killed mid-send (action timeout, deploy) never writes `failed`:
    // once its heartbeat is stale, mark it so the admin can retry it.
    const sending = await ctx.db
      .query('newsletterEditions')
      .withIndex('by_status', (q) => q.eq('status', 'sending'))
      .take(SCHEDULED_EDITIONS_PER_RUN);
    let stalled = 0;
    for (const edition of sending) {
      if (now - edition.updatedAt < SENDING_STALE_MS) continue;
      await ctx.db.patch(edition._id, {
        status: 'failed',
        sendError: 'The send stopped without finishing (no progress for 30 minutes)',
        updatedAt: now,
      });
      stalled++;
    }

    return { checked: due.length, triggered: toSend.length, stalled };
  },
});

/** One Resend batch (its limit is 100 emails) per page of active subscribers. */
const RECIPIENT_PAGE_SIZE = 100;
/** Pages per action run; then the action schedules itself, so no run nears the action time limit. */
const PAGES_PER_RUN = 10;
/** Plain editions: 2 pages of 100 single sends at ~1 a second (~200 s) stay inside the 10-minute action limit. */
const PLAIN_PAGES_PER_RUN = 2;

type SendResult = { success: boolean; recipientCount?: number; error?: string };

/**
 * Order of an A/B test, so nobody is sent two subjects: an arm (`a`/`b`) may
 * not go once a `rest` of its key has started; the `rest` may not go while an
 * arm is scheduled, sending or failed (retry it, or abandon it with
 * `newsletterCampaign.abandonArm`). It may be queued (scheduled no earlier
 * than its arms) while they are only scheduled or sending (`queueable`); its
 * claim then waits instead of failing. Null when this edition may be scheduled
 * or claimed.
 */
type SplitBlock = {
  message: string;
  /** The arm can never go again (its rest started): abandon it. */ abandon: boolean;
  /**
   * A rest held up only by arms that are scheduled or sending: it may be
   * scheduled for no earlier than `waitingFor` (the latest arm's time), and a
   * scheduled rest that comes due before they finish waits instead of failing.
   */
  queueable?: boolean;
  waitingFor?: number;
};

async function splitClaimBlocker(
  ctx: Pick<MutationCtx, 'db'>,
  edition: Doc<'newsletterEditions'>,
): Promise<SplitBlock | null> {
  const split = edition.audience?.split;
  if (!split) return null;
  const siblings = (await splitKeyEditions(ctx.db, split.key)).filter((other) => other._id !== edition._id);
  // Two editions of the same key and arm never run at once: each would read the
  // other's recipients as not reached yet.
  const sameArmSending = siblings.find(
    (other) =>
      other.audience?.split?.arm === split.arm &&
      other.status === 'sending' &&
      Date.now() - other.updatedAt < SENDING_STALE_MS,
  );
  if (sameArmSending) {
    // Transient: once the other one finishes, this one may go.
    return { message: 'Another edition of this A/B test and arm is sending; wait for it to finish', abandon: false };
  }
  if (split.arm !== 'rest') {
    const startedRest = siblings.find(
      (other) =>
        other.audience?.split?.arm === 'rest' &&
        (other.status === 'sending' ||
          other.status === 'sent' ||
          (other.recipientCount ?? 0) + (other.skippedCount ?? 0) > 0),
    );
    return startedRest
      ? { message: 'The rest of this A/B test has already started; an arm can no longer be sent', abandon: true }
      : null;
  }
  const pendingArms = siblings.filter(
    (other) =>
      other.audience?.split?.arm !== 'rest' &&
      other.abandonedAt === undefined &&
      // A draft arm never scheduled blocks too: send it or abandon it first.
      (other.status === 'draft' ||
        other.status === 'scheduled' ||
        other.status === 'sending' ||
        other.status === 'failed'),
  );
  if (pendingArms.length === 0) return null;
  const now = Date.now();
  const queueable = pendingArms.every(
    (other) =>
      (other.status === 'scheduled' && other.scheduledFor !== undefined) ||
      (other.status === 'sending' && now - other.updatedAt < SENDING_STALE_MS),
  );
  return {
    message: 'An arm of this A/B test is still a draft, scheduled, sending or failed; retry or abandon it first',
    abandon: false,
    ...(queueable
      ? { queueable: true, waitingFor: Math.max(...pendingArms.map((other) => other.scheduledFor ?? now)) }
      : {}),
  };
}

function sendBlocker(edition: Doc<'newsletterEditions'>, now: number): string | null {
  if (edition.automation) return 'Sent by an automation, never broadcast';
  if (edition.abandonedAt !== undefined) return 'Abandoned A/B arm, never sent';
  if (edition.status === 'sent') return 'Already sent';
  if (edition.status === 'sending' && now - edition.updatedAt < SENDING_STALE_MS) return 'Already sending';
  return null;
}

/**
 * Internal: Atomically claim an edition for sending.
 * Mutations are serialized, so of two concurrent triggers (cron + manual
 * sendNow, or a double-click) exactly one flips the status to 'sending' and
 * wins the claim; the loser is told not to send. A `failed` edition (or one
 * whose run was cut off) can be claimed again to retry it.
 */
export const claimForSending = internalMutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }): Promise<{ claimed: boolean; reason?: string }> => {
    const edition = await ctx.db.get(id);
    if (!edition) return { claimed: false, reason: 'Edition not found' };
    const blocker = sendBlocker(edition, Date.now());
    if (blocker) return { claimed: false, reason: blocker };
    const splitBlock = await splitClaimBlocker(ctx, edition);
    if (splitBlock?.queueable && edition.status === 'scheduled') {
      // A scheduled rest whose arms are still scheduled or sending stays
      // scheduled: the next cron run tries again once they are sent.
      console.info(
        `A/B rest ${id} is due but waits for its arms (until ${new Date(splitBlock.waitingFor ?? 0).toISOString()})`,
      );
      return { claimed: false, reason: 'Waiting for the A/B arms to be sent' };
    }
    if (splitBlock) {
      // Only an arm whose rest already started can never go: it is abandoned,
      // so it does not hold up a later rest. Any other block is transient.
      await ctx.db.patch(id, {
        status: 'failed',
        sendError: splitBlock.message,
        ...(splitBlock.abandon ? { abandonedAt: Date.now() } : {}),
        updatedAt: Date.now(),
      });
      return { claimed: false, reason: splitBlock.message };
    }
    const now = Date.now();
    const freezeSplit = edition.audience?.split && edition.splitFrozenAt === undefined;
    await ctx.db.patch(id, {
      status: 'sending',
      sendError: undefined,
      ...(freezeSplit ? { splitFrozenAt: now } : {}),
      ...(edition.firstClaimedAt === undefined ? { firstClaimedAt: now } : {}),
      updatedAt: now,
    });
    return { claimed: true };
  },
});

/**
 * Internal: Send a newsletter edition to every active subscriber with valid
 * consent in its audience: claim it, then deliver page by page.
 */
export const sendEdition = internalAction({
  args: { editionId: v.id('newsletterEditions') },
  handler: async (ctx, { editionId }): Promise<SendResult> => {
    const edition = await ctx.runQuery(internal.newsletterEditions.getEditionInternal, { id: editionId });
    if (!edition) {
      throw new Error('Edition not found');
    }

    // Atomically claim before doing any work — guards against double-send when
    // the 5-min cron and a manual sendNow (or a double-click) race.
    const claim = await ctx.runMutation(internal.newsletterEditions.claimForSending, { id: editionId });
    if (!claim.claimed) {
      return { success: false, error: claim.reason };
    }
    return deliverPages(ctx, editionId, null);
  },
});

/** Internal: the next pages of a send that is still `sending`. */
export const continueSending = internalAction({
  args: { editionId: v.id('newsletterEditions'), cursor: v.string() },
  handler: async (ctx, { editionId, cursor }): Promise<SendResult> => deliverPages(ctx, editionId, cursor),
});

/**
 * Deliver up to `PAGES_PER_RUN` pages, then hand over to `continueSending`.
 * Each recipient's unsubscribe token records the delivery, so a retry after a
 * failure skips who already got the edition, and the same batch carries the
 * same Resend idempotency key, so a batch Resend accepted but we never
 * recorded is not sent twice (within Resend's 24 h key window). `sent` is
 * written only after the last page; any error marks the edition `failed`.
 */
async function deliverPages(ctx: ActionCtx, editionId: Id<'newsletterEditions'>, start: string | null) {
  let cursor = start;
  // Plain editions send one email per request at Resend's rate limit (~1 minute
  // a page), so fewer pages fit in one action run.
  const stored = await ctx.runQuery(internal.newsletterEditions.getEditionInternal, { id: editionId });
  const pagesPerRun = stored?.kind === 'plain' ? PLAIN_PAGES_PER_RUN : PAGES_PER_RUN;
  try {
    for (let run = 0; run < pagesPerRun; run++) {
      const page: RecipientPage = await ctx.runMutation(internal.newsletterEditions.prepareRecipientPage, {
        editionId,
        cursor,
      });
      if (!page.edition) return { success: false, error: 'Send stopped' };
      if (page.recipients.length > 0) {
        const result = await sendToRecipients(ctx, page.edition, page.recipients, `career-drop-${editionId}`);
        if (!result.recorded && (result.delivered.length > 0 || result.skipped.length > 0)) {
          await ctx.runMutation(internal.newsletterEditions.recordDeliveries, {
            editionId,
            emails: result.delivered,
            skipped: result.skipped,
            messageIds: result.messageIds,
          });
        }
        // Permanent refusals were recorded as skipped above; only a transient
        // error stops the run, and a retry resumes at this page.
        if (result.errorCount > 0) {
          const error = `Resend could not take ${result.errorCount} of ${page.recipients.length} emails (transient)`;
          await ctx.runMutation(internal.newsletterEditions.markSendFailed, { id: editionId, error });
          return { success: false, error };
        }
      }
      if (page.isDone) {
        const recipientCount: number = await ctx.runMutation(internal.newsletterEditions.markAsSent, { id: editionId });
        return { success: true, recipientCount };
      }
      cursor = page.continueCursor;
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await ctx.runMutation(internal.newsletterEditions.markSendFailed, { id: editionId, error });
    throw err;
  }
  await ctx.scheduler.runAfter(0, internal.newsletterEditions.continueSending, { editionId, cursor: cursor! });
  return { success: true };
}

export type Recipient = {
  email: string;
  unsubscribeToken: string;
  firstName?: string;
  /** Plain editions: whether this recipient gets the extra line (fixed on the token). */
  showExtraLine?: boolean;
  /** The delivery token row: a plain send's idempotency key is built from it. */
  tokenId?: Id<'newsletterUnsubscribeTokens'>;
};

/** Resend idempotency key of one plain campaign delivery: nothing but the edition and the token. */
export function campaignIdempotencyKey(
  editionId: Id<'newsletterEditions'>,
  tokenId: Id<'newsletterUnsubscribeTokens'>,
): string {
  return `campaign-${editionId}-${tokenId}`;
}

export type DeliveryResult = {
  /** Set when the sender already recorded these outcomes on the edition (plain sends). */
  recorded?: boolean;
  delivered: string[];
  skipped: Array<{ email: string; reason: string }>;
  errorCount: number;
  messageIds: Array<{ email: string; id: string }>;
};

/**
 * Render and send one edition (template or plain) to these recipients. With
 * an idempotency key prefix it is a real send; without, a test send.
 */
export async function sendToRecipients(
  ctx: ActionCtx,
  edition: Doc<'newsletterEditions'>,
  recipients: Recipient[],
  idempotencyKeyPrefix: string | undefined,
  titlePrefix = '',
): Promise<DeliveryResult> {
  if (edition.kind === 'plain') {
    if (!edition.plain) throw new Error('Plain edition without content');
    const plain = titlePrefix ? { ...edition.plain, subject: `${titlePrefix}${edition.plain.subject}` } : edition.plain;
    // Real sends: one key per delivery token, independent of content and batch.
    return ctx.runAction(internal.sendNewsletter.sendPlainBatch, {
      plain,
      recipients: recipients.map(({ email, unsubscribeToken, firstName, showExtraLine, tokenId }) => ({
        email,
        unsubscribeToken,
        firstName,
        ...(showExtraLine ? { showExtraLine } : {}),
        ...(idempotencyKeyPrefix && tokenId
          ? { idempotencyKey: campaignIdempotencyKey(edition._id, tokenId), tokenId }
          : {}),
      })),
      // Real sends record attempts and outcomes as they go.
      ...(idempotencyKeyPrefix ? { editionId: edition._id } : {}),
    });
  }
  const { tipOfTheWeek, featuredResource, motivationalQuote } = edition;
  if (!tipOfTheWeek || !featuredResource || !motivationalQuote) throw new Error('Template edition is incomplete');
  return ctx.runAction(internal.sendNewsletter.sendBatch, {
    edition: {
      editionNumber: edition.editionNumber,
      title: `${titlePrefix}${edition.title}`,
      previewText: edition.previewText,
      tipOfTheWeek,
      featuredResource,
      motivationalQuote,
      communityHighlight: edition.communityHighlight,
      ctaSection: edition.ctaSection,
    },
    recipients: recipients.map(({ email, unsubscribeToken }) => ({ email, unsubscribeToken })),
    idempotencyKeyPrefix,
    // Real sends are tagged with the edition, so an early webhook event is parked, not dropped.
    ...(idempotencyKeyPrefix ? { editionId: edition._id } : {}),
  });
}

/** The split context of an edition being sent: its own freeze time and, for `rest`, its arm editions. */
export async function splitContextFor(
  ctx: Pick<QueryCtx, 'db'>,
  edition: Pick<Doc<'newsletterEditions'>, 'audience' | 'splitFrozenAt'> & { _id?: Id<'newsletterEditions'> },
  now: number,
): Promise<SplitContext> {
  const split = edition.audience?.split;
  const siblings = split ? await splitKeyEditions(ctx.db, split.key) : [];
  return {
    frozenAt: edition.splitFrozenAt ?? now,
    siblingEditionIds: siblings.filter((other) => other._id !== edition._id).map((other) => other._id),
  };
}

/** `{nombre}` for one address: the first name stored for it, or '' (the greeting falls back). */
export async function firstNameFor(ctx: Pick<QueryCtx, 'db'>, email: string): Promise<string> {
  return firstNameOf(await storedNameFor(ctx.db, email));
}

/**
 * What a plain delivery is personalised with, fixed on its token when minted:
 * the first name and, when the edition has an extra line, whether it shows.
 */
export async function personalizationFor(
  ctx: Pick<QueryCtx, 'db'>,
  email: string,
  plain: PlainContent | undefined,
): Promise<{ firstName: string; showExtraLine?: boolean }> {
  const firstName = await firstNameFor(ctx, email);
  if (!plain?.extraLine) return { firstName };
  return { firstName, showExtraLine: extraLineApplies(plain.extraLine, await diagnosticProfileFor(ctx.db, email)) };
}

type RecipientPage = {
  edition: Doc<'newsletterEditions'> | null;
  recipients: Recipient[];
  continueCursor: string;
  isDone: boolean;
};

/**
 * Internal: one page of active subscribers, filtered to the edition's
 * audience and to who has not received it yet, each with its unsubscribe
 * token for this edition (reused on a retry). Also the run's heartbeat.
 * Returns no edition once it is no longer `sending` (deleted meanwhile).
 */
export const prepareRecipientPage = internalMutation({
  args: { editionId: v.id('newsletterEditions'), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { editionId, cursor }): Promise<RecipientPage> => {
    const stored = await ctx.db.get(editionId);
    if (!stored || stored.status !== 'sending') {
      return { edition: null, recipients: [], continueCursor: '', isDone: true };
    }
    const audience = stored.audience;
    const split = await splitContextFor(ctx, stored, Date.now());
    const page = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_status', (q) => q.eq('status', 'active'))
      .paginate({ cursor, numItems: RECIPIENT_PAGE_SIZE });
    const recipients: RecipientPage['recipients'] = [];
    for (const subscriber of page.page) {
      if ((await firstFailedStep(ctx.db, subscriber, audience, split)) !== null) continue;
      const email = subscriber.email.toLowerCase();
      const minted = await ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', editionId).eq('email', email))
        .first();
      if (minted?.deliveredAt !== undefined || minted?.skippedAt !== undefined) continue;
      // Past the replay window: never resent (it counts as reached).
      if (minted?.attemptExpiredAt !== undefined) continue;
      // The first name is fixed when the token is minted, so a retried batch
      // renders the same bytes under the same idempotency key.
      const token =
        minted ??
        (await insertUnsubscribeToken(ctx, email, editionId, {
          subscriberId: subscriber._id,
          ...(stored.kind === 'plain' ? await personalizationFor(ctx, email, stored.plain) : {}),
        }));
      recipients.push({
        email: subscriber.email,
        unsubscribeToken: token.token,
        tokenId: token._id,
        ...(stored.kind === 'plain'
          ? { firstName: token.firstName ?? '', showExtraLine: token.showExtraLine ?? false }
          : {}),
      });
    }
    await ctx.db.patch(editionId, { updatedAt: Date.now() });
    return {
      edition: readEdition(stored),
      recipients,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Internal: record who Resend accepted the edition for, and who it refused for
 * good (with the reason, so the admin can fix the address), and count both.
 */
export const recordDeliveries = internalMutation({
  args: {
    editionId: v.id('newsletterEditions'),
    emails: v.array(v.string()),
    skipped: v.optional(v.array(v.object({ email: v.string(), reason: v.string() }))),
    messageIds: v.optional(v.array(v.object({ email: v.string(), id: v.string() }))),
  },
  handler: async (ctx, { editionId, emails, skipped = [], messageIds = [] }) => {
    const edition = await ctx.db.get(editionId);
    if (!edition) return;
    const now = Date.now();
    const tokenFor = (address: string) =>
      ctx.db
        .query('newsletterUnsubscribeTokens')
        .withIndex('by_edition_email', (q) => q.eq('editionId', editionId).eq('email', address.toLowerCase()))
        .first();
    const idOf = new Map(messageIds.map(({ email, id }) => [email.toLowerCase(), id]));
    let delivered = 0;
    for (const address of emails) {
      const token = await tokenFor(address);
      if (!token || token.deliveredAt !== undefined || token.skippedAt !== undefined) continue;
      const resendMessageId = idOf.get(address.toLowerCase());
      await ctx.db.patch(token._id, { deliveredAt: now, ...(resendMessageId ? { resendMessageId } : {}) });
      // Webhook events that arrived before this delivery was recorded.
      if (resendMessageId) await applyParkedEvents(ctx, { ...token, deliveredAt: now, resendMessageId });
      delivered++;
    }
    let refused = 0;
    for (const { email, reason } of skipped) {
      const token = await tokenFor(email);
      if (!token || token.deliveredAt !== undefined || token.skippedAt !== undefined) continue;
      await ctx.db.patch(token._id, { skippedAt: now, skipReason: reason });
      refused++;
    }
    await ctx.db.patch(editionId, {
      recipientCount: (edition.recipientCount ?? 0) + delivered,
      skippedCount: (edition.skippedCount ?? 0) + refused,
      updatedAt: now,
    });
  },
});

/** An unresolved attempt older than this is never resent: Resend keeps idempotency keys 24 h. */
export const ATTEMPT_REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;

/**
 * Internal: Resend is about to be called for this delivery. Atomically, just
 * before the call: an attempt left unresolved for more than 23 h is marked
 * `attemptExpiredAt` and never sent again (its key may be gone, so a resend
 * could duplicate; it counts as reached and is checked by hand); the
 * recipient is checked again against consent, suppression and the edition's
 * filters (Pro buyers included for the automation), and refused without a
 * send or a skip when anything changed; otherwise `attemptedAt` is written,
 * so an answer lost from here on still counts as maybe delivered.
 */
export const claimRecipientSend = internalMutation({
  args: { tokenId: v.id('newsletterUnsubscribeTokens'), leaseOwner: v.optional(v.string()) },
  handler: async (ctx, { tokenId, leaseOwner }): Promise<{ send: boolean; reason?: string }> => {
    const token = await ctx.db.get(tokenId);
    if (!token || !token.editionId) return { send: false, reason: 'gone' };
    if (token.deliveredAt !== undefined || token.skippedAt !== undefined) return { send: false, reason: 'resolved' };
    if (token.attemptExpiredAt !== undefined) return { send: false, reason: 'expired' };
    const now = Date.now();
    if (token.attemptedAt !== undefined && now - token.attemptedAt > ATTEMPT_REPLAY_WINDOW_MS) {
      // An expired follow-up slot is never due again either.
      await ctx.db.patch(tokenId, { attemptExpiredAt: now, followUpDueAt: undefined });
      console.warn('An unresolved send is past the 23 h replay window; marked for a manual check');
      return { send: false, reason: 'expired' };
    }
    const edition = await ctx.db.get(token.editionId);
    if (!edition) return { send: false, reason: 'gone' };
    if (token.automation === 'diagnosticFollowUp') {
      // The follow-up's last word, reloaded now: still on, not in the final 3 h
      // before its deadline, and this run still holds the slot's lease.
      const config = await ctx.db
        .query('newsletterAutomations')
        .withIndex('by_key', (q) => q.eq('key', 'diagnosticFollowUp'))
        .first();
      if (!config?.enabled) return { send: false, reason: 'automationOff' };
      if (config.sendBefore === undefined || now >= followUpCutoff(config.sendBefore)) {
        return { send: false, reason: 'pastDeadline' };
      }
      // The automation moved to another edition while this run was in flight:
      // a never-attempted slot never sends the replaced content (the next run
      // re-plans it onto the current edition); an attempted one finishes on its own.
      if (token.attemptedAt === undefined && config.editionId !== token.editionId) {
        return { send: false, reason: 'editionReplaced' };
      }
      const leased = token.followUpLeaseUntil !== undefined && token.followUpLeaseUntil > now;
      if (!leaseOwner || token.followUpLeaseOwner !== leaseOwner || !leased)
        return { send: false, reason: 'notLeaseOwner' };
    }
    const subscriber = token.subscriberId
      ? await ctx.db.get(token.subscriberId)
      : await ctx.db
          .query('newsletterSubscribers')
          .withIndex('by_email', (q) => q.eq('email', token.email))
          .first();
    if (!subscriber) return { send: false, reason: 'ineligible:consent' };
    const failed = await firstFailedStep(
      ctx.db,
      subscriber,
      edition.audience,
      await splitContextFor(ctx, edition, now),
    );
    if (failed) return { send: false, reason: `ineligible:${failed}` };
    if (edition.automation && (await isProBuyer(ctx.db, token.email))) {
      return { send: false, reason: 'ineligible:proBuyer' };
    }
    if (token.attemptedAt === undefined) await ctx.db.patch(tokenId, { attemptedAt: now });
    return { send: true };
  },
});

/** Internal: the send stopped; `sendNow` retries it. */
export const markSendFailed = internalMutation({
  args: { id: v.id('newsletterEditions'), error: v.string() },
  handler: async (ctx, { id, error }) => {
    const edition = await ctx.db.get(id);
    if (!edition || edition.status !== 'sending') return;
    await ctx.db.patch(id, { status: 'failed', sendError: error.slice(0, 500), updatedAt: Date.now() });
  },
});

/**
 * Internal: Get edition data for sending.
 */
export const getEditionInternal = internalQuery({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    const edition = await ctx.db.get(id);
    return edition && readEdition(edition);
  },
});

/** Admin: how many people an audience reaches, and the consented subscribers per segment. */
export const previewAudience = query({
  args: { segments: v.optional(v.array(audienceSegmentValidator)) },
  handler: async (ctx, { segments }) => {
    await requireAdmin(ctx);
    const active = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_status', (q) => q.eq('status', 'active'))
      .collect();
    const bySegment: Record<AudienceSegment, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, M: 0, none: 0 };
    let recipients = 0;
    for (const subscriber of active) {
      if (!hasMarketingConsent(subscriber) || subscriber.deliverySuppressedAt !== undefined) continue;
      bySegment[audienceSegmentOf(subscriber)] += 1;
      if (inAudience(subscriber, segments)) recipients += 1;
    }
    return { recipients, bySegment };
  },
});

/** One unsubscribe token for one edition; valid for `UNSUBSCRIBE_TOKEN_TTL_MS` (a year). */
async function insertUnsubscribeToken(
  ctx: MutationCtx,
  email: string,
  editionId: Id<'newsletterEditions'>,
  extra: { subscriberId?: Id<'newsletterSubscribers'>; firstName?: string; showExtraLine?: boolean } = {},
): Promise<Doc<'newsletterUnsubscribeTokens'>> {
  const token = crypto.randomUUID();
  const now = Date.now();
  const id = await ctx.db.insert('newsletterUnsubscribeTokens', {
    email: email.toLowerCase(),
    token,
    createdAt: now,
    expiresAt: now + UNSUBSCRIBE_TOKEN_TTL_MS,
    used: false,
    editionId,
    ...extra,
  });
  return (await ctx.db.get(id))!;
}

const TOKEN_CLEANUP_BATCH_SIZE = 500;

/**
 * Internal: Delete expired unsubscribe tokens so the table cannot grow without
 * bound. Uses the by_expiresAt index; batched (<=500/run) to stay under the
 * per-mutation write limit, and a full batch schedules the next one. Driven by
 * the daily cron.
 */
export const cleanupExpiredTokens = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(TOKEN_CLEANUP_BATCH_SIZE);

    for (const token of expired) await ctx.db.delete(token._id);
    if (expired.length === TOKEN_CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.newsletterEditions.cleanupExpiredTokens, {});
    }
    return { deleted: expired.length };
  },
});

/** Internal: every page was delivered. Returns the final recipient count. */
export const markAsSent = internalMutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }): Promise<number> => {
    const edition = await ctx.db.get(id);
    if (!edition) return 0;
    const recipientCount = edition.recipientCount ?? 0;
    await ctx.db.patch(id, { status: 'sent', sentAt: Date.now(), recipientCount, updatedAt: Date.now() });
    return recipientCount;
  },
});

/**
 * Public: Send newsletter now (triggers immediate send).
 */
export const sendNow = mutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) {
      throw new Error('Edition not found');
    }
    if (edition.status === 'sent') {
      throw new Error('Edition already sent');
    }
    if (edition.automation) {
      throw new Error('This edition is sent by an automation, one person at a time; it cannot be broadcast');
    }
    if (edition.abandonedAt !== undefined) {
      throw new Error('Este brazo está abandonado: no se puede enviar');
    }
    if (sendBlocker(edition, Date.now())) {
      throw new Error('Edition is being sent');
    }
    const splitBlock = await splitClaimBlocker(ctx, edition);
    if (splitBlock?.queueable) {
      // Sending it now would only fail it (or, if scheduled, do nothing): its arms have not gone yet.
      throw new Error('The A/B arms of this test have not been sent yet; the rest goes on its own after them');
    }

    // Schedule immediate send (a `failed` edition resumes with who did not get it)
    await ctx.scheduler.runAfter(0, internal.newsletterEditions.sendEdition, { editionId: id });

    return { success: true, message: 'Send triggered' };
  },
});

/**
 * Public: Validate and unsubscribe via token.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- public by design, gated by a single-use random unsubscribe token
export const validateAndUnsubscribe = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const tokenRecord = await ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_token', (q) => q.eq('token', token))
      .first();

    if (!tokenRecord) {
      return { success: false, errorCode: 'invalidToken' as const, error: 'Token inválido' };
    }
    if (tokenRecord.used) {
      return { success: false, errorCode: 'alreadyUsed' as const, error: 'Este enlace ya fue utilizado' };
    }
    // Check expiration (handle legacy tokens without expiresAt)
    if (tokenRecord.expiresAt && tokenRecord.expiresAt < Date.now()) {
      return { success: false, errorCode: 'expired' as const, error: 'Este enlace ha expirado' };
    }

    // Mark token as used
    await ctx.db.patch(tokenRecord._id, { used: true });

    // A single-address test send: the link works end to end but changes no subscription.
    if (tokenRecord.scope === 'test') {
      return { success: true, email: tokenRecord.email, scope: 'newsletter' as const };
    }

    // Job-search reminder links unsubscribe from the reminders only, never the newsletter.
    if (tokenRecord.scope === 'jobSearch') {
      // The account the reminder went to, too: its email may have changed since.
      await optOutOfJobSearchReminders(ctx, tokenRecord.email, { userId: tokenRecord.userId });
      return { success: true, email: tokenRecord.email, scope: 'jobSearch' as const };
    }

    // Unsubscribe the email
    const subscriber = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', tokenRecord.email))
      .first();

    const unsubscribedAt = Date.now();
    if (subscriber) {
      await ctx.db.patch(subscriber._id, { status: 'unsubscribed', unsubscribedAt });
    } else {
      await ctx.db.insert('newsletterSubscribers', {
        email: tokenRecord.email,
        subscribedAt: unsubscribedAt,
        status: 'unsubscribed',
        unsubscribedAt,
      });
    }
    await cancelPendingConfirmations(ctx, tokenRecord.email);

    return { success: true, email: tokenRecord.email, scope: 'newsletter' as const };
  },
});

/**
 * Get edition stats for admin dashboard.
 */
export const getStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const editions = await ctx.db.query('newsletterEditions').collect();

    const draft = editions.filter((e) => e.status === 'draft').length;
    const scheduled = editions.filter((e) => e.status === 'scheduled').length;
    const sent = editions.filter((e) => e.status === 'sent').length;
    const sending = editions.filter((e) => e.status === 'sending').length;
    const failed = editions.filter((e) => e.status === 'failed').length;
    const totalRecipients = editions.reduce((sum, e) => sum + (e.recipientCount ?? 0), 0);

    return {
      total: editions.length,
      draft,
      scheduled,
      sending,
      sent,
      failed,
      totalRecipients,
    };
  },
});

/**
 * Send edition to admin users only (for testing).
 */
export const sendToAdmins = mutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const edition = await ctx.db.get(id);
    if (!edition) {
      throw new Error('Edition not found');
    }

    await ctx.scheduler.runAfter(0, internal.newsletterEditions.sendEditionToAdmins, { editionId: id });

    return { success: true, message: 'Test send to admins triggered' };
  },
});

/**
 * Internal: Send edition to admin users only.
 */
export const sendEditionToAdmins = internalAction({
  args: { editionId: v.id('newsletterEditions') },
  handler: async (ctx, { editionId }) => {
    const edition = await ctx.runQuery(internal.newsletterEditions.getEditionInternal, { id: editionId });
    if (!edition) {
      throw new Error('Edition not found');
    }

    const adminEmails: string[] = await ctx.runQuery(internal.users.getAdminEmails, {});

    if (adminEmails.length === 0) {
      return { success: false, error: 'No admin users configured' };
    }

    const recipientsWithTokens = adminEmails.map((email) => ({
      email,
      unsubscribeToken: 'admin-test',
    }));

    const result = await sendToRecipients(ctx, edition, recipientsWithTokens, undefined, '[TEST] ');

    return { success: true, recipientCount: result.delivered.length };
  },
});

/** The audience of a copy: without the A/B split; a started plain edition's recipients excluded. */
function duplicateAudience(source: Doc<'newsletterEditions'>): EditionAudience | undefined {
  const base = source.audience?.split ? { ...source.audience, split: undefined } : source.audience;
  const started =
    source.kind === 'plain' &&
    (source.firstClaimedAt !== undefined || (source.recipientCount ?? 0) + (source.skippedCount ?? 0) > 0);
  if (!started) return base ? normalizeEditionAudience(base) : undefined;
  return normalizeEditionAudience({
    segments: base?.segments ?? [],
    ...base,
    excludeReceivedEditionIds: [...(base?.excludeReceivedEditionIds ?? []), source._id],
  });
}

/**
 * Duplicate a sent edition as a new draft for re-sending.
 */
export const duplicateAsDraft = mutation({
  args: { id: v.id('newsletterEditions') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const stored = await ctx.db.get(id);
    if (!stored) {
      throw new Error('Edition not found');
    }
    const edition = readEdition(stored);
    // A copy of an A/B edition would be a broadcast to the whole audience of a
    // test arm: refused; write a new edition instead.
    if (stored.audience?.split) throw new Error('An A/B edition cannot be duplicated; create a new edition instead');

    // A plain campaign email takes no Career Drop number (`PLAIN_EDITION_NUMBER`).
    const latest = await ctx.db.query('newsletterEditions').withIndex('by_edition').order('desc').first();

    const newEditionNumber = edition.kind === 'plain' ? PLAIN_EDITION_NUMBER : (latest?.editionNumber ?? 0) + 1;
    const now = Date.now();

    const newId = await ctx.db.insert('newsletterEditions', {
      editionNumber: newEditionNumber,
      title: edition.title,
      previewText: edition.previewText,
      tipOfTheWeek: edition.tipOfTheWeek,
      featuredResource: edition.featuredResource,
      motivationalQuote: edition.motivationalQuote,
      communityHighlight: edition.communityHighlight,
      ctaSection: edition.ctaSection,
      ...(edition.kind === 'plain' ? { kind: edition.kind, plain: edition.plain } : {}),
      // A copy is never another arm of the same A/B test, and a copy of a plain
      // edition that already went out to someone never reaches them again.
      audience: duplicateAudience(stored),
      contentFormat: 'raw',
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    });

    return { id: newId, editionNumber: newEditionNumber };
  },
});
