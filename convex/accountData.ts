import { ConvexError, v, type Infer } from 'convex/values';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { normalizeEmail } from './lib/utils';
import { deleteFileIfPresent } from './lib/storageCleanup';
import { ACCESS_TABLES, COUNTED_TABLES, SUMMED_TABLES, countKey, factsOf } from './lib/tables';
import { decrementCounts } from './lib/tableCounts';
import { adjustSeats } from './lib/timedLicenses';
import {
  ACCOUNT_TABLES,
  exportProjection,
  policyFor,
  storageIdsOf,
  subjectKeys,
  type AccountSource,
  type AccountSubject,
  type AccountTable,
  type TablePolicy,
} from './lib/accountData';
import { ACCOUNT_DELETE_ERRORS, confirmationMatches } from './lib/accountDeletion';

/**
 * Self-service account erasure (GDPR art. 17) and data export (art. 15/20).
 *
 * Deletion runs through `/api/account/delete`, which cancels any live Stripe
 * subscription first and then calls `deleteMyAccount` over the server bridge:
 * sign-in, sessions and OAuth/MCP tokens are revoked in that transaction, and
 * `eraseStep` walks `lib/accountData.ts` in bounded batches until the users
 * row itself is deleted. Export runs through `/api/account/export`, which pages
 * `exportPage` and zips the rows with the stored files.
 */

/** Statuses of a recurring Stripe subscription that can still charge or renew. */
const LIVE_RECURRING_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete']);

/** Deleted documents per erasure transaction (aiJobs weigh more, see batchSize). */
const ERASE_BUDGET = 200;
const DEFAULT_BATCH = 100;
const EXPORT_PAGE = 50;

const positionValidator = v.object({
  tableIndex: v.number(),
  sourceIndex: v.number(),
  keyIndex: v.number(),
  cursor: v.union(v.string(), v.null()),
});
type Position = Infer<typeof positionValidator>;

const START: Position = { tableIndex: 0, sourceIndex: 0, keyIndex: 0, cursor: null };

const subjectValidator = v.object({ userId: v.id('users'), emails: v.array(v.string()) });

/**
 * The account's own email, as stored and lower-cased. Never the canonical form
 * (`normalizedEmail` strips +tags): `ana+x@` must not match `ana@`'s rows.
 */
function subjectOf(user: Doc<'users'>): AccountSubject {
  const emails = user.email ? [...new Set([user.email, normalizeEmail(user.email)])] : [];
  return { userId: user._id, emails };
}

/** Organizations the user still owns: deleting the account would leave them ownerless. */
async function ownedActiveOrganizations(ctx: QueryCtx, userId: Id<'users'>): Promise<Doc<'organizations'>[]> {
  const [owned, created] = await Promise.all([
    ctx.db
      .query('organizations')
      .withIndex('by_owner', (q) => q.eq('ownerUserId', userId))
      .take(50),
    ctx.db
      .query('organizations')
      .withIndex('by_createdBy', (q) => q.eq('createdBy', userId))
      .take(50),
  ]);
  const legacyOwned = created.filter((organization) => organization.ownerUserId === undefined);
  return [...owned, ...legacyOwned].filter((organization) =>
    organization.status ? organization.status !== 'archived' : organization.isActive !== false,
  );
}

async function liveRecurringSubscriptionIds(ctx: QueryCtx, userId: Id<'users'>): Promise<string[]> {
  const rows = await ctx.db
    .query('billingSubscriptions')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(100);
  return [
    ...new Set(
      rows
        .filter((row) => row.stripeSubscriptionId && LIVE_RECURRING_STATUSES.has(row.status))
        .map((row) => row.stripeSubscriptionId as string),
    ),
  ];
}

/**
 * What the delete route needs before touching Stripe: blockers stop the flow
 * before any subscription is cancelled.
 */
export const getDeletionPreflight = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const organizations = await ownedActiveOrganizations(ctx, userId);
    return {
      blockers: organizations.length > 0 ? [ACCOUNT_DELETE_ERRORS.organizationOwner] : [],
      ownedOrganizations: organizations.map((organization) => organization.name),
      liveSubscriptionIds: await liveRecurringSubscriptionIds(ctx, userId),
    };
  },
});

/**
 * What else goes when a row is erased: child rows deleted through their parent
 * (the policy's `cascade`) and the seat a licence redemption took.
 */
const ON_ERASE: Partial<Record<AccountTable, (ctx: MutationCtx, doc: Record<string, unknown>) => Promise<void>>> = {
  authSessions: async (ctx, doc) => {
    const tokens = await ctx.db
      .query('authRefreshTokens')
      .withIndex('sessionId', (q) => q.eq('sessionId', doc._id as Id<'authSessions'>))
      .collect();
    for (const token of tokens) await ctx.db.delete(token._id);
  },
  authAccounts: async (ctx, doc) => {
    const codes = await ctx.db
      .query('authVerificationCodes')
      .withIndex('accountId', (q) => q.eq('accountId', doc._id as Id<'authAccounts'>))
      .collect();
    for (const code of codes) await ctx.db.delete(code._id);
  },
  timedLicenseRedemptions: async (ctx, doc) => {
    // The seat goes back to the licence with the account (never below 0).
    const license = await ctx.db.get(doc.licenseId as Id<'timedLicenses'>);
    if (license) await adjustSeats(ctx.db, license, -1);
  },
};

async function deleteRow(ctx: MutationCtx, table: AccountTable, doc: Record<string, unknown> & { _id: string }) {
  for (const storageId of new Set(storageIdsOf(policyFor(table), doc))) await deleteFileIfPresent(ctx, storageId);
  await ON_ERASE[table]?.(ctx, doc);
  await ctx.db.delete(doc._id as Id<TableNames>);
}

/** Final step: per-user counters and running sums, the profile image and the users row. */
async function deleteUserRow(ctx: MutationCtx, subject: AccountSubject) {
  const summedKeys = SUMMED_TABLES.flatMap((table) => factsOf(table).summed?.key ?? []);
  const keys = [...COUNTED_TABLES, ...summedKeys];
  for (const key of keys) {
    const counter = await ctx.db
      .query('tableCounts')
      .withIndex('by_tableName', (q) => q.eq('tableName', countKey(key, subject.userId)))
      .first();
    if (counter) await ctx.db.delete(counter._id);
  }
  const user = await ctx.db.get(subject.userId);
  if (!user) return;
  await deleteRow(ctx, 'users', user);
  await decrementCounts(ctx, 'users', [user]);
}

type ErasePolicy = Extract<TablePolicy, { kind: 'erase' }>;

interface SourceStep {
  table: AccountTable;
  policy: ErasePolicy;
  source: AccountSource;
  key: string;
}

/**
 * The one walk over the inventory, shared by erasure and export: moves
 * `position` forward to the next (table, source, subject key) with rows to
 * read, resetting the cursor whenever it moves. Null once only the users row
 * is left. `only` limits the walk to those tables.
 */
function nextSource(position: Position, subject: AccountSubject, only?: ReadonlySet<string>): SourceStep | null {
  while (position.tableIndex < ACCOUNT_TABLES.length) {
    const table = ACCOUNT_TABLES[position.tableIndex];
    const policy = table === null || table === 'users' || (only && !only.has(table)) ? null : policyFor(table);
    if (!table || !policy || policy.kind !== 'erase' || position.sourceIndex >= policy.sources.length) {
      Object.assign(position, { tableIndex: position.tableIndex + 1, sourceIndex: 0, keyIndex: 0, cursor: null });
      continue;
    }
    const source = policy.sources[position.sourceIndex];
    const keys = subjectKeys(source, subject);
    if (position.keyIndex >= keys.length) {
      Object.assign(position, { sourceIndex: position.sourceIndex + 1, keyIndex: 0, cursor: null });
      continue;
    }
    return { table, policy, source, key: keys[position.keyIndex] };
  }
  return null;
}

/**
 * Deletes the subject's rows from `position` on, within one transaction's
 * budget. Returns the next position, or null when the account is gone.
 * `only` limits the walk to the given tables (used to revoke access at once).
 */
async function eraseFrom(
  ctx: MutationCtx,
  subject: AccountSubject,
  start: Position,
  only?: ReadonlySet<string>,
): Promise<Position | null> {
  const position = { ...start, cursor: null };
  let budget = ERASE_BUDGET;
  for (let step = nextSource(position, subject, only); step; step = nextSource(position, subject, only)) {
    const batch = step.policy.batchSize ?? DEFAULT_BATCH;
    const weight = DEFAULT_BATCH / batch;
    const size = Math.max(1, Math.min(batch, Math.floor(budget / weight)));
    const rows = (await step.source.find(ctx.db, step.key, subject.userId).take(size)) as Array<
      Record<string, unknown> & { _id: string }
    >;
    for (const row of rows) await deleteRow(ctx, step.table, row);
    await decrementCounts(ctx, step.table, rows);
    budget -= rows.length * weight;

    if (rows.length < size) position.keyIndex += 1;
    if (budget <= 0) return position;
  }
  if (only) return position;
  await deleteUserRow(ctx, subject);
  return null;
}

/** Tables cleared inside the request so sign-in and API access end immediately. */
const ACCESS_ONLY: ReadonlySet<string> = new Set(ACCESS_TABLES);

/**
 * Deletes the caller's account. Server-bridge only: `/api/account/delete`
 * cancels the Stripe subscription before calling it, so a browser cannot skip
 * that step. The subject comes from the authenticated identity.
 */
export const deleteMyAccount = mutation({
  args: { bridgeSecret: v.optional(v.string()), confirmation: v.string() },
  handler: async (ctx, { bridgeSecret, confirmation }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError('Not authenticated');
    if (!confirmationMatches(confirmation, user.email)) {
      throw new ConvexError({ code: ACCOUNT_DELETE_ERRORS.confirmationMismatch });
    }
    if ((await ownedActiveOrganizations(ctx, userId)).length > 0) {
      throw new ConvexError({ code: ACCOUNT_DELETE_ERRORS.organizationOwner });
    }

    // A repeated request while the erasure runs must not start a second chain.
    if (user.deletionRequestedAt) return { scheduled: true };
    await ctx.db.patch(userId, { deletionRequestedAt: Date.now() });
    const subject = subjectOf(user);
    let position: Position | null = START;
    while (position && position.tableIndex < ACCOUNT_TABLES.length) {
      position = await eraseFrom(ctx, subject, position, ACCESS_ONLY);
    }
    await ctx.scheduler.runAfter(0, internal.accountData.eraseStep, { subject, position: START });
    return { scheduled: true };
  },
});

/** One bounded erasure batch; reschedules itself until the users row is gone. */
export const eraseStep = internalMutation({
  args: { subject: subjectValidator, position: positionValidator },
  handler: async (ctx, { subject, position }) => {
    const next = await eraseFrom(ctx, subject, position);
    if (next) {
      await ctx.scheduler.runAfter(0, internal.accountData.eraseStep, { subject, position: next });
    } else {
      console.log(`[accountData] erased account ${subject.userId}`);
    }
    return { done: next === null };
  },
});

const exportFileValidator = v.object({
  table: v.string(),
  storageId: v.id('_storage'),
  contentType: v.optional(v.string()),
  url: v.string(),
});

/**
 * One page of the caller's data export. Start without a position and pass
 * `next` back until it is null. Each call reads one source (Convex allows one
 * paginated query per function).
 */
export const exportPage = query({
  args: { position: v.optional(positionValidator) },
  returns: v.object({
    table: v.union(v.string(), v.null()),
    rows: v.array(v.any()),
    files: v.array(exportFileValidator),
    next: v.union(positionValidator, v.null()),
  }),
  handler: async (ctx, { position: start }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError('Not authenticated');
    const subject = subjectOf(user);
    const position: Position = { ...(start ?? START) };
    const step = nextSource(position, subject);
    if (step) {
      const page = await step.source
        .find(ctx.db, step.key, subject.userId)
        .paginate({ numItems: Math.min(step.policy.batchSize ?? EXPORT_PAGE, EXPORT_PAGE), cursor: position.cursor });
      const rows = page.page as Array<Record<string, unknown>>;
      const next: Position = page.isDone
        ? { ...position, keyIndex: position.keyIndex + 1, cursor: null }
        : { ...position, cursor: page.continueCursor };
      return {
        table: step.table,
        rows: rows.map((row) => exportProjection(step.policy, row)),
        files: await exportFiles(
          ctx,
          step.table,
          rows.flatMap((row) => storageIdsOf(step.policy, row)),
        ),
        next,
      };
    }
    const userPolicy = policyFor('users');
    return {
      table: 'users',
      rows: [exportProjection(userPolicy, user)],
      files: await exportFiles(ctx, 'users', storageIdsOf(userPolicy, user)),
      next: null,
    };
  },
});

async function exportFiles(ctx: QueryCtx, table: string, storageIds: Id<'_storage'>[]) {
  const files: Infer<typeof exportFileValidator>[] = [];
  for (const storageId of new Set(storageIds)) {
    const metadata = await ctx.db.system.get(storageId);
    const url = metadata ? await ctx.storage.getUrl(storageId) : null;
    if (url) files.push({ table, storageId, contentType: metadata?.contentType, url });
  }
  return files;
}
