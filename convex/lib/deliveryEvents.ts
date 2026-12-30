import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { subscriberForDelivery } from './campaignAudience';
import { describeError } from './logSafe';
import { optOutOfJobSearchReminders, SUPPRESSION_RANK } from './jobSearchOptOut';

/**
 * Resend delivery events applied to one edition delivery (its unsubscribe
 * token). Shared by the webhook (`convex/resendWebhook.ts`) and by
 * `newsletterEditions.recordDeliveries`, which applies the events that
 * arrived before the delivery was recorded (parked by the webhook).
 */

export const TRACKED_TYPES = [
  'email.delivered',
  'email.opened',
  'email.clicked',
  'email.bounced',
  'email.complained',
  'email.failed',
  'email.suppressed',
];

export type DeliveryEvent = {
  type: string;
  /** Resend's `bounce.type`: only `Permanent` suppresses the address. */
  bounceType?: string;
  /** A click on the email's own unsubscribe link: not engagement. */
  unsubscribeClick?: boolean;
};

type Db = Pick<MutationCtx, 'db' | 'scheduler'>;

/**
 * Record the first delivery confirmation, open, click, bounce (any, and
 * permanent apart) or complaint of a delivery; suppress the address on a
 * permanent bounce, a complaint or Resend's suppression. On a job-search
 * reminder (token scope `jobSearch`) that also turns the account's reminders
 * off, with the reason.
 */
export async function applyDeliveryEvent(
  ctx: Db,
  delivery: Doc<'newsletterUnsubscribeTokens'>,
  event: DeliveryEvent,
  now: number,
): Promise<void> {
  const { type } = event;
  if (type === 'email.delivered' && delivery.deliveryConfirmedAt === undefined) {
    await ctx.db.patch(delivery._id, { deliveryConfirmedAt: now });
  }
  if (type === 'email.opened' && delivery.openedAt === undefined) await ctx.db.patch(delivery._id, { openedAt: now });
  if (type === 'email.failed' && delivery.failedAt === undefined) await ctx.db.patch(delivery._id, { failedAt: now });
  if (type === 'email.suppressed' && delivery.suppressedAt === undefined) {
    await ctx.db.patch(delivery._id, { suppressedAt: now });
  }
  if (type === 'email.clicked' && !event.unsubscribeClick && delivery.clickedAt === undefined) {
    // A click implies the email was opened, even when the open pixel was blocked.
    await ctx.db.patch(delivery._id, { clickedAt: now, openedAt: delivery.openedAt ?? now });
  }
  const hardBounce = type === 'email.bounced' && event.bounceType === 'Permanent';
  if (type === 'email.bounced' && delivery.bouncedAt === undefined)
    await ctx.db.patch(delivery._id, { bouncedAt: now });
  if (hardBounce && delivery.hardBouncedAt === undefined) await ctx.db.patch(delivery._id, { hardBouncedAt: now });
  if (type === 'email.complained' && delivery.complainedAt === undefined) {
    await ctx.db.patch(delivery._id, { complainedAt: now });
  }
  // Resend's own suppression list means it will not send there either: suppress locally too.
  if (hardBounce || type === 'email.complained' || type === 'email.suppressed') {
    await suppress(ctx, delivery, type, now);
    if (delivery.scope === 'jobSearch') {
      await optOutOfJobSearchReminders(ctx, delivery.email, {
        userId: delivery.userId,
        suppression: suppressionReason(type),
      });
    }
  }
  // Engagement after the campaign-inactive rule ran: the reader is back in later editions. Last,
  // and isolated: it can never fail the event (the engagement write and the svix-id row stay).
  if (type === 'email.opened' || (type === 'email.clicked' && !event.unsubscribeClick)) {
    await scheduleInactiveClear(ctx, delivery);
  }
}

async function suppress(
  ctx: Db,
  delivery: Doc<'newsletterUnsubscribeTokens'>,
  type: string,
  now: number,
): Promise<void> {
  const subscriber = await subscriberForDelivery(ctx.db, delivery, { scanLegacy: false });
  if (!subscriber) return;
  const reason = suppressionReason(type);
  if (subscriber.deliverySuppressedAt === undefined) {
    await ctx.db.patch(subscriber._id, { deliverySuppressedAt: now, deliverySuppressedReason: reason });
  } else if (SUPPRESSION_RANK[reason] > SUPPRESSION_RANK[subscriber.deliverySuppressedReason ?? 'bounced']) {
    // Monotonic, `complained > suppressed > bounced`: a stronger reason
    // upgrades a weaker one (only `bounced` is cleared by renewed consent);
    // nothing ever downgrades one.
    await ctx.db.patch(subscriber._id, { deliverySuppressedReason: reason });
  }
}

/**
 * Schedule the clear of the subscriber's `campaignInactiveAt` after an open
 * or a real click on an edition (`newsletterCampaign.clearInactiveForDelivery`
 * re-reads and clears it). A cheap indexed read here; an address not found by
 * index is left to the scheduled mutation, which may scan for legacy casing.
 * Any failure is logged (no PII) and swallowed.
 */
async function scheduleInactiveClear(ctx: Db, delivery: Doc<'newsletterUnsubscribeTokens'>): Promise<void> {
  if (delivery.editionId === undefined) return;
  try {
    const subscriber = await subscriberForDelivery(ctx.db, delivery, { scanLegacy: false });
    if (subscriber && subscriber.campaignInactiveAt === undefined) return;
    await ctx.scheduler.runAfter(0, internal.newsletterCampaign.clearInactiveForDelivery, { tokenId: delivery._id });
  } catch (error) {
    console.warn('Campaign-inactive clear not scheduled:', describeError(error));
  }
}

/** Only the weakest suppression, `bounced`, is cleared by renewed consent (SUPPRESSION_RANK). */
function suppressionReason(type: string): 'complained' | 'suppressed' | 'bounced' {
  return type === 'email.complained' ? 'complained' : type === 'email.suppressed' ? 'suppressed' : 'bounced';
}

/** Parked events applied per mutation; more continue in `resendWebhook.drainParked`. */
export const PARKED_BATCH = 50;

/**
 * Apply, once, the events the webhook parked for this delivery's Resend id,
 * in batches of 50; a full batch schedules the next one, so none is left.
 */
export async function applyParkedEvents(
  ctx: Pick<MutationCtx, 'db' | 'scheduler'>,
  delivery: Doc<'newsletterUnsubscribeTokens'>,
): Promise<number> {
  if (!delivery.resendMessageId) return 0;
  const parked = await ctx.db
    .query('newsletterWebhookEvents')
    .withIndex('by_resendMessageId_parked', (q) => q.eq('resendMessageId', delivery.resendMessageId).eq('parked', true))
    .take(PARKED_BATCH);
  let current = delivery;
  for (const event of parked) {
    await applyDeliveryEvent(ctx, current, event, event.receivedAt);
    await ctx.db.patch(event._id, { parked: false });
    current = (await ctx.db.get(delivery._id)) ?? current;
  }
  if (parked.length === PARKED_BATCH) {
    await ctx.scheduler.runAfter(0, internal.resendWebhook.drainParked, { tokenId: delivery._id });
  }
  return parked.length;
}
