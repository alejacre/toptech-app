import { v, type Infer } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Segment } from '../../src/lib/career-diagnostic/engine';

/**
 * Who a newsletter edition may reach, and how subscribers are segmented.
 *
 * A subscriber carries the segment (A-E, M) of their latest career
 * diagnostic, copied whenever the row is written and whenever the same email
 * submits a diagnostic. An edition may target some segments; `none` stands
 * for subscribers who never did the diagnostic.
 */
export const audienceSegmentValidator = v.union(
  v.literal('A'),
  v.literal('B'),
  v.literal('C'),
  v.literal('D'),
  v.literal('E'),
  v.literal('M'),
  v.literal('none'),
);
export type AudienceSegment = Infer<typeof audienceSegmentValidator>;

/**
 * Manual review of rows written before consent was recorded (no `source`):
 * `valid` = the person asked for the newsletter under the consent wording,
 * `doubtful` = asked for it before that wording existed, `invalid` =
 * subscribed as a side effect of a resource download.
 */
export const legacyConsentValidator = v.union(v.literal('valid'), v.literal('doubtful'), v.literal('invalid'));

/**
 * Valid marketing consent: active, and either the person's own recorded
 * opt-in (any source but `admin`, with its wording version) or, for a row
 * with no recorded source at all, a legacy review of `valid`. A later write
 * sets `source`, so it always overrides the legacy review: a fresh opt-in
 * counts, an admin action (never the person's consent) does not.
 */
export function hasMarketingConsent(subscriber: Doc<'newsletterSubscribers'>): boolean {
  if (subscriber.status !== 'active') return false;
  if (subscriber.source === undefined) return subscriber.legacyConsent === 'valid';
  return subscriber.source !== 'admin' && subscriber.consentVersion !== undefined;
}

export function audienceSegmentOf(subscriber: Doc<'newsletterSubscribers'>): AudienceSegment {
  return subscriber.diagnosticSegment ?? 'none';
}

/**
 * No segment list (or an empty one) means every consented subscriber. An
 * address the Resend webhook suppressed (hard bounce, complaint) is never in
 * an audience.
 */
export function inAudience(subscriber: Doc<'newsletterSubscribers'>, segments?: readonly AudienceSegment[]): boolean {
  if (!hasMarketingConsent(subscriber)) return false;
  if (subscriber.deliverySuppressedAt !== undefined) return false;
  return !segments?.length || segments.includes(audienceSegmentOf(subscriber));
}

/** Segment of the newest diagnostic sent with this (normalized) email, if any. */
async function latestDiagnosticSegment(ctx: Pick<QueryCtx, 'db'>, email: string): Promise<Segment | undefined> {
  const lead = await ctx.db
    .query('careerDiagnosticLeads')
    .withIndex('by_email', (q) => q.eq('email', email))
    .order('desc')
    .first();
  return lead?.segment;
}

/** Spread into a subscriber insert or patch: the segment only when there is one. */
export async function segmentFields(
  ctx: Pick<QueryCtx, 'db'>,
  email: string,
): Promise<{ diagnosticSegment?: Segment }> {
  const segment = await latestDiagnosticSegment(ctx, email);
  return segment ? { diagnosticSegment: segment } : {};
}

/**
 * Every unsubscribe path calls this: a confirmation link requested before the
 * unsubscribe must not reactivate the address later (the request rides on the
 * token, not on the row). Bounded: at most one token a day is ever created.
 */
export async function cancelPendingConfirmations(ctx: Pick<MutationCtx, 'db'>, email: string): Promise<void> {
  const tokens = await ctx.db
    .query('newsletterConfirmTokens')
    .withIndex('by_email', (q) => q.eq('email', email))
    .take(50);
  for (const token of tokens) if (!token.used) await ctx.db.delete(token._id);
}

/** Setting that turns the pending-row purge from report-only into real deletes. */
export const PENDING_PURGE_SETTING = 'newsletter.pendingPurgeEnabled';

/**
 * The pending-row purge (`newsletter.purgeUnconfirmedSubscribers`) only
 * reports what it would do until an admin sets `PENDING_PURGE_SETTING` to
 * `true` (`settings.set`), after checking a dry-run report.
 */
export async function pendingPurgeEnabled(ctx: Pick<QueryCtx, 'db'>): Promise<boolean> {
  const row = await ctx.db
    .query('settings')
    .withIndex('by_key', (q) => q.eq('key', PENDING_PURGE_SETTING))
    .first();
  return row?.value === true;
}

/**
 * A `pending` row that is nothing but an unconfirmed form request: a form
 * source and no trace of an earlier subscription (confirmed once, an admin or
 * signup write, a legacy review or recorded unsubscribe, or a row from before
 * `source` existed). Only such a row may be deleted; any other one goes back
 * to `unsubscribed`.
 */
export function isPureFormRequest(row: Doc<'newsletterSubscribers'>): boolean {
  return (
    row.status === 'pending' &&
    (row.source === 'footer' || row.source === 'resource' || row.source === 'diagnostic') &&
    row.confirmedAt === undefined &&
    row.legacyConsent === undefined &&
    row.unsubscribedAt === undefined
  );
}
