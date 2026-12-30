import { v, type Infer } from 'convex/values';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import type { GenericDatabaseReader } from 'convex/server';
import { getUserActiveSubscription } from './billingHelpers';
import { audienceSegmentValidator, hasMarketingConsent, inAudience } from './newsletterAudience';
import {
  CANONICAL_EMAIL_CLAIMED_BY_MULTIPLE_USERS,
  findUniqueUserByCanonicalEmail,
  findUserByEmail,
  loadUnkeyedUsers,
} from './userLookup';
import { normalizeEmail } from './utils';

/**
 * Campaign filters an edition's audience may add on top of the consent rule
 * and the diagnostic segments (`newsletterAudience.inAudience`). Each one only
 * narrows the audience: nobody without valid marketing consent is ever added.
 *.
 */

/**
 * Subject A/B test: a deterministic, seeded split of the audience into arm
 * `a` (25 %), arm `b` (25 %) and the `rest` (50 %), by a hash of `key` and the
 * email (`splitBucketOf`). An arm freezes when it is scheduled (or claimed by
 * a send) and reaches only who had valid consent by then (`confirmedAt`, else
 * `subscribedAt`, at most `splitFrozenAt`). The `rest` edition reaches its own
 * bucket plus every bucket-a/b subscriber, so a later signup, a late
 * confirmation or an abandoned arm is never left out. Whatever the arm, an
 * edition never reaches anyone another edition of the same key already
 * reached (delivered or refused): nobody gets two subjects of one test. The
 * claim order rules live in `newsletterEditions.claimForSending`. Give the
 * three editions of one test the same key.
 */
export const splitArmValidator = v.union(v.literal('a'), v.literal('b'), v.literal('rest'));
export type SplitArm = Infer<typeof splitArmValidator>;
export const splitValidator = v.object({
  key: v.string(),
  arm: splitArmValidator,
});

export const campaignAudienceFields = {
  segments: v.array(audienceSegmentValidator),
  split: v.optional(splitValidator),
  /** Only who was delivered at least one of these editions (its unsubscribe token has `deliveredAt`). */
  receivedEditionIds: v.optional(v.array(v.id('newsletterEditions'))),
  /** Leave out whoever one of these editions reached or may have reached (a duplicate of a started edition). */
  excludeReceivedEditionIds: v.optional(v.array(v.id('newsletterEditions'))),
  /** Only who never submitted a career diagnostic with this email (`careerDiagnosticLeads.by_email`). */
  withoutDiagnostic: v.optional(v.boolean()),
  /** Leave out anyone with an active paid plan or any Pro purchase (`pro_3m_150`). */
  excludeProBuyers: v.optional(v.boolean()),
  /** Leave out subscribers marked campaign-inactive (`newsletterSubscribers.campaignInactiveAt`). */
  excludeCampaignInactive: v.optional(v.boolean()),
};
export const editionAudienceValidator = v.object(campaignAudienceFields);
export type EditionAudience = Infer<typeof editionAudienceValidator>;

const SPLIT_KEY = /^[a-z0-9_-]{1,40}$/;

/** Throws on a filter the admin typed wrong. */
export function validateCampaignAudience(audience: EditionAudience | undefined): void {
  if (!audience) return;
  if (audience.receivedEditionIds && audience.receivedEditionIds.length > 20) {
    throw new Error('Como mucho 20 ediciones en receivedEditionIds');
  }
  if (audience.excludeReceivedEditionIds && audience.excludeReceivedEditionIds.length > 20) {
    throw new Error('Como mucho 20 ediciones en excludeReceivedEditionIds');
  }
  if (audience.split && !SPLIT_KEY.test(audience.split.key)) {
    throw new Error('La clave del split solo admite a-z, 0-9, - y _ (máx. 40)');
  }
}

/** An audience worth storing: any segment or any campaign filter. */
export function normalizeEditionAudience(audience: EditionAudience | undefined): EditionAudience | undefined {
  if (!audience) return undefined;
  const segments = [...new Set(audience.segments)];
  const normalized: EditionAudience = { segments };
  if (audience.split) normalized.split = audience.split;
  const received = [...new Set(audience.receivedEditionIds ?? [])];
  if (received.length) normalized.receivedEditionIds = received;
  const excluded = [...new Set(audience.excludeReceivedEditionIds ?? [])];
  if (excluded.length) normalized.excludeReceivedEditionIds = excluded;
  if (audience.withoutDiagnostic) normalized.withoutDiagnostic = true;
  if (audience.excludeProBuyers) normalized.excludeProBuyers = true;
  if (audience.excludeCampaignInactive) normalized.excludeCampaignInactive = true;
  const hasFilter = Object.keys(normalized).length > 1;
  return segments.length || hasFilter ? normalized : undefined;
}

type Db = GenericDatabaseReader<DataModel>;

/** FNV-1a (32 bit) of key and email, as a bucket 0-99. */
function bucketOf(key: string, email: string): number {
  let hash = 0x811c9dc5;
  const input = `${key}:${email.toLowerCase()}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

/** Arm `a` = buckets 0-24, `b` = 25-49, `rest` = 50-99. */
export function splitBucketOf(key: string, email: string): SplitArm {
  const bucket = bucketOf(key, email);
  return bucket < 25 ? 'a' : bucket < 50 ? 'b' : 'rest';
}

/** Editions one A/B key may have: an A/B test has three. */
const SPLIT_KEY_LIMIT = 100;
/** An account has a handful of billing rows; the bound only keeps the read finite. */
const BILLING_ROWS_LIMIT = 100;

/** The editions of a split key (any arm), by index; more than any real test is refused, never cut. */
export async function splitKeyEditions(db: Db, key: string): Promise<Doc<'newsletterEditions'>[]> {
  const editions = await db
    .query('newsletterEditions')
    .withIndex('by_split_key', (q) => q.eq('audience.split.key', key))
    .take(SPLIT_KEY_LIMIT + 1);
  if (editions.length > SPLIT_KEY_LIMIT)
    throw new Error(`More than ${SPLIT_KEY_LIMIT} editions share the A/B key ${key}`);
  return editions;
}

/** When this subscriber's consent took effect: the confirmation, else the signup. */
export function consentSince(subscriber: Doc<'newsletterSubscribers'>): number {
  return subscriber.confirmedAt ?? subscriber.subscribedAt;
}

/**
 * Whether one of these editions reached, or may have reached, this address:
 * delivered, refused for good, or attempted (Resend was called and the answer
 * is not recorded yet; `sendNow` on that edition resolves it).
 */
export async function reachedByAny(
  db: Db,
  editionIds: readonly Id<'newsletterEditions'>[],
  email: string,
): Promise<boolean> {
  for (const editionId of editionIds) {
    const token = await db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_edition_email', (q) => q.eq('editionId', editionId).eq('email', email.toLowerCase()))
      .first();
    if (
      token &&
      (token.deliveredAt !== undefined || token.skippedAt !== undefined || token.attemptedAt !== undefined)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether the split puts this subscriber in the edition. An arm: its bucket,
 * with consent since no later than `frozenAt` (the edition's own freeze; `now`
 * in a draft preview). The rest: every bucket. Either way, nobody another
 * edition of the key already reached.
 */
export async function inSplit(
  db: Db,
  subscriber: Doc<'newsletterSubscribers'>,
  split: Infer<typeof splitValidator>,
  context: SplitContext,
): Promise<boolean> {
  if (split.arm !== 'rest') {
    if (splitBucketOf(split.key, subscriber.email) !== split.arm) return false;
    if (consentSince(subscriber) > context.frozenAt) return false;
  }
  return !(await reachedByAny(db, context.siblingEditionIds, subscriber.email));
}

/** The paid plans that include the Pro tools: a buyer of any of them never gets a Pro offer. */
export const PRO_PLAN_CODES: readonly string[] = [
  'pro_monthly_4900',
  'pro_3m_150',
  'premium_3m_oneoff',
  'elite_3m_500',
  'elite_6m_1500',
];

/** Whether this email ever bought a Pro plan (a row past checkout, refunds included) or has any active paid plan. */
/**
 * The un-keyed users scan, once per transaction (the `db` object is one per
 * transaction): a page of 100 recipients reads it once, not 100 times.
 */
const unkeyedUsersByTransaction = new WeakMap<object, Promise<Doc<'users'>[]>>();
function unkeyedUsersOnce(db: Db): Promise<Doc<'users'>[]> {
  let pending = unkeyedUsersByTransaction.get(db);
  if (!pending) {
    pending = loadUnkeyedUsers({ db });
    unkeyedUsersByTransaction.set(db, pending);
  }
  return pending;
}

export async function isProBuyer(db: Db, email: string): Promise<boolean> {
  // The repo's canonical lookup (`canonicalEmailKey`, `normalizedEmail` and a
  // bounded scan of rows not yet keyed). It throws when an address is claimed
  // by more than one account or the scan is incomplete: fail closed, a buyer.
  // Only the known ambiguity is a buyer; any other failure (the bounded scan
  // overflowing, a read error) propagates and fails the send, never "everyone
  // is a buyer" in silence.
  let user: Doc<'users'> | null;
  try {
    user = await findUniqueUserByCanonicalEmail({ db }, normalizeEmail(email), await unkeyedUsersOnce(db));
  } catch (error) {
    if (error instanceof Error && error.message === CANONICAL_EMAIL_CLAIMED_BY_MULTIPLE_USERS) {
      console.warn('An address is claimed by more than one account; treated as a Pro buyer');
      return true;
    }
    throw error;
  }
  if (!user) return false;
  const rows = await db
    .query('billingSubscriptions')
    .withIndex('by_user', (q) => q.eq('userId', user._id))
    .take(BILLING_ROWS_LIMIT + 1);
  if (rows.length > BILLING_ROWS_LIMIT) return true;
  if (rows.some((row) => PRO_PLAN_CODES.includes(row.planCode) && row.status !== 'incomplete')) return true;
  const active = await getUserActiveSubscription(db, user._id);
  return active?.effectiveStatus === 'active' || active?.effectiveStatus === 'trialing';
}

export async function hasCompletedDiagnostic(db: Db, email: string): Promise<boolean> {
  const lead = await db
    .query('careerDiagnosticLeads')
    .withIndex('by_email', (q) => q.eq('email', normalizeEmail(email)))
    .first();
  return lead !== null;
}

export async function wasDeliveredAny(
  db: Db,
  editionIds: readonly Id<'newsletterEditions'>[],
  email: string,
): Promise<boolean> {
  for (const editionId of editionIds) {
    const token = await db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_edition_email', (q) => q.eq('editionId', editionId).eq('email', email.toLowerCase()))
      .first();
    // Accepted by Resend but then suppressed by it: never delivered.
    if (token?.deliveredAt !== undefined && token.suppressedAt === undefined) return true;
  }
  return false;
}

export type AudienceStep =
  | 'consent'
  | 'suppressed'
  | 'segments'
  | 'campaignInactive'
  | 'split'
  | 'receivedEdition'
  | 'excludedEdition'
  | 'withoutDiagnostic'
  | 'excludeProBuyers';

export const AUDIENCE_STEPS: readonly AudienceStep[] = [
  'consent',
  'suppressed',
  'segments',
  'campaignInactive',
  'split',
  'receivedEdition',
  'excludedEdition',
  'withoutDiagnostic',
  'excludeProBuyers',
];

/** What the split check needs: the edition's freeze time and the other editions of its key. */
export type SplitContext = { frozenAt: number; siblingEditionIds: Id<'newsletterEditions'>[] };

/**
 * The first filter this subscriber fails, or null when the edition reaches
 * them. Consent, delivery suppression (a hard bounce or a complaint) and
 * segments first (no lookups), then the campaign filters.
 */
export async function firstFailedStep(
  db: Db,
  subscriber: Doc<'newsletterSubscribers'>,
  audience: EditionAudience | undefined,
  split: SplitContext,
): Promise<AudienceStep | null> {
  if (!hasMarketingConsent(subscriber)) return 'consent';
  if (subscriber.deliverySuppressedAt !== undefined) return 'suppressed';
  if (!inAudience(subscriber, audience?.segments)) return 'segments';
  if (!audience) return null;
  if (audience.excludeCampaignInactive && subscriber.campaignInactiveAt !== undefined) return 'campaignInactive';
  if (audience.split && !(await inSplit(db, subscriber, audience.split, split))) return 'split';
  if (
    audience.receivedEditionIds?.length &&
    !(await wasDeliveredAny(db, audience.receivedEditionIds, subscriber.email))
  ) {
    return 'receivedEdition';
  }
  if (
    audience.excludeReceivedEditionIds?.length &&
    (await reachedByAny(db, audience.excludeReceivedEditionIds, subscriber.email))
  ) {
    return 'excludedEdition';
  }
  if (audience.withoutDiagnostic && (await hasCompletedDiagnostic(db, subscriber.email))) return 'withoutDiagnostic';
  if (audience.excludeProBuyers && (await isProBuyer(db, subscriber.email))) return 'excludeProBuyers';
  return null;
}

/**
 * The diagnostic that created and confirmed this address's subscription
 * (`newsletterSubscribers.diagnosticLeadId`), never a later submission
 * typed on the public form with the same email.
 */
async function confirmedDiagnosticLead(
  db: Db,
  subscriber: Doc<'newsletterSubscribers'> | null,
  normalized: string,
): Promise<Doc<'careerDiagnosticLeads'> | null> {
  if (subscriber?.source !== 'diagnostic' || subscriber.confirmedAt === undefined || !subscriber.diagnosticLeadId) {
    return null;
  }
  const lead = await db.get(subscriber.diagnosticLeadId);
  return lead?.email === normalized ? lead : null;
}

async function subscriberByEmail(db: Db, normalized: string) {
  return db
    .query('newsletterSubscribers')
    .withIndex('by_email', (q) => q.eq('email', normalized))
    .first();
}

/**
 * Full name for `{nombre}`: the account's `users.name`; without one, the name
 * on the diagnostic that created and confirmed this subscription
 * (`newsletterSubscribers.diagnosticLeadId`), never a later submission;
 * otherwise none, and the greeting falls back to "Hola:".
 */
export async function storedNameFor(db: Db, email: string): Promise<string | undefined> {
  const normalized = normalizeEmail(email);
  const user = await findUserByEmail({ db }, normalized);
  if (user?.name?.trim()) return user.name;
  const lead = await confirmedDiagnosticLead(db, await subscriberByEmail(db, normalized), normalized);
  return lead?.name || undefined;
}

/**
 * Who the extra line of a plain edition is for: the subscriber's diagnostic
 * segment (`diagnosticSegment`, the field the segment filter uses) and the
 * second brake of their confirmed diagnostic (as `{nombre}`: never a later
 * submission).
 */
export async function diagnosticProfileFor(
  db: Db,
  email: string,
): Promise<{
  segment?: Doc<'careerDiagnosticLeads'>['segment'];
  secondBrake?: Doc<'careerDiagnosticLeads'>['secondBrake'];
}> {
  const normalized = normalizeEmail(email);
  const subscriber = await subscriberByEmail(db, normalized);
  const lead = await confirmedDiagnosticLead(db, subscriber, normalized);
  return {
    ...(subscriber?.diagnosticSegment ? { segment: subscriber.diagnosticSegment } : {}),
    ...(lead?.secondBrake ? { secondBrake: lead.secondBrake } : {}),
  };
}

/** Whether two audiences differ, field by field once normalized (key order never matters). */
export function audienceChanged(before: EditionAudience | undefined, after: EditionAudience | undefined): boolean {
  const a = normalizeEditionAudience(before);
  const b = normalizeEditionAudience(after);
  if (!a || !b) return a !== b;
  const sameList = <T>(x: readonly T[] | undefined, y: readonly T[] | undefined) =>
    (x ?? []).length === (y ?? []).length &&
    [...(x ?? [])].sort().every((item, i) => item === [...(y ?? [])].sort()[i]);
  return (
    !sameList(a.segments, b.segments) ||
    a.split?.key !== b.split?.key ||
    a.split?.arm !== b.split?.arm ||
    !sameList(a.receivedEditionIds, b.receivedEditionIds) ||
    !sameList(a.excludeReceivedEditionIds, b.excludeReceivedEditionIds) ||
    Boolean(a.withoutDiagnostic) !== Boolean(b.withoutDiagnostic) ||
    Boolean(a.excludeProBuyers) !== Boolean(b.excludeProBuyers) ||
    Boolean(a.excludeCampaignInactive) !== Boolean(b.excludeCampaignInactive)
  );
}

/** Rows a legacy (un-normalized casing) scan reads: the whole list, and more. */
export const LEGACY_SCAN_LIMIT = 10_000;

/**
 * Rows whose normalized email is in `emails`, from one bounded scan of the
 * table (rows written before emails were normalized keep their casing).
 * `incomplete` when the table has more rows than `limit`.
 */
export async function legacyRowsFor(
  db: Db,
  emails: ReadonlySet<string>,
  limit: number,
): Promise<{ rows: Doc<'newsletterSubscribers'>[]; incomplete: boolean }> {
  const scanned = await db.query('newsletterSubscribers').take(limit + 1);
  return {
    rows: scanned.slice(0, limit).filter((row) => emails.has(normalizeEmail(row.email))),
    incomplete: scanned.length > limit,
  };
}

/**
 * The subscriber row of a delivery: its `subscriberId` while that row exists;
 * else by email, exact first, then normalized; with `scanLegacy`, a bounded
 * scan for a row with legacy casing too (kept out of webhook mutations).
 */
export async function subscriberForDelivery(
  db: Db,
  delivery: Pick<Doc<'newsletterUnsubscribeTokens'>, 'email' | 'subscriberId'>,
  { scanLegacy }: { scanLegacy: boolean },
): Promise<Doc<'newsletterSubscribers'> | null> {
  if (delivery.subscriberId) {
    const row = await db.get(delivery.subscriberId);
    if (row) return row;
  }
  const byEmail = (email: string) =>
    db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
  const exact = await byEmail(delivery.email);
  if (exact) return exact;
  const normalized = normalizeEmail(delivery.email);
  if (normalized !== delivery.email) {
    const row = await byEmail(normalized);
    if (row) return row;
  }
  if (!scanLegacy) return null;
  return (await legacyRowsFor(db, new Set([normalized]), LEGACY_SCAN_LIMIT)).rows[0] ?? null;
}
