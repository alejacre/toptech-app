import { internalAction, internalMutation, internalQuery } from './_generated/server';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import { v, type VLiteral } from 'convex/values';
import { canonicalEmail, normalizeEmail } from './lib/utils';
import { canonicalEmailKeyFor } from './lib/userLookup';
import { VOICE_CHARGED_SECONDS_SEEDED, batchSizeOf, storageIdsIn } from './lib/tables';
import { addSettledSeconds } from './lib/voiceChargedSeconds';
import { UNLINK_TABLES, type UnlinkTable } from './lib/jobApplicationLinks';
import { policyFor } from './lib/accountData';
import {
  DETAILS_BACKFILL_PAGE_SIZE,
  hasText,
  loadDetailsRow,
  storeDetailsRow,
  textOf,
} from './lib/jobApplicationDetails';

type WalkedPage<K extends string> = { continueCursor: string; isDone: boolean } & Record<K, number>;

/** Run a paged write from the first page to the last, adding its counts to `totals`; returns the pages run. */
async function walkPages<K extends string>(
  totals: Record<K, number>,
  runPage: (cursor: string | undefined) => Promise<WalkedPage<NoInfer<K>>>,
): Promise<number> {
  let cursor: string | undefined;
  for (let pages = 1; ; pages++) {
    const page = await runPage(cursor);
    for (const key of Object.keys(totals) as K[]) totals[key] += page[key];
    if (page.isDone) return pages;
    cursor = page.continueCursor;
  }
}

/** Tables whose links to an application are cleared, not deleted, when it goes (`lib/jobApplicationLinks.ts`). */
const referenceTableValidator = v.union(
  ...(UNLINK_TABLES.map((table) => v.literal(table)) as [VLiteral<UnlinkTable>, ...VLiteral<UnlinkTable>[]]),
);

const ephemeralStorageTableValidator = v.union(v.literal('ttsCache'), v.literal('audioOwners'));
type EphemeralStorageTable = 'ttsCache' | 'audioOwners';

/**
 * One bounded page of canonical email claims. Only tiny canonical strings and
 * ids leave the transaction; user documents never cross into the action.
 */
export const collectEmailClaimsPage = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('users').paginate({
      cursor: cursor ?? null,
      numItems: 200,
    });
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      claims: page.page.map((user) => {
        const keys = new Set<string>();
        if (user.email) keys.add(canonicalEmail(user.email));
        if (user.normalizedEmail) keys.add(canonicalEmail(user.normalizedEmail));
        return { userId: user._id, keys: [...keys] };
      }),
    };
  },
});

/**
 * One bounded write page. `collisionKeys` is the pre-computed global set of
 * canonical inboxes claimed by more than one user; users whose canonical email
 * is in it are skipped as a group instead of guessed.
 */
export const backfillNormalizedEmailsPage = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
    collisionKeys: v.array(v.string()),
  },
  handler: async (ctx, { cursor, dryRun = true, collisionKeys }) => {
    const collisions = new Set(collisionKeys);
    const page = await ctx.db.query('users').paginate({
      cursor: cursor ?? null,
      numItems: 100,
    });
    let missingEmail = 0;
    let collisionSkipped = 0;
    let unchanged = 0;
    let eligible = 0;
    let updated = 0;

    for (const user of page.page) {
      if (!user.email) {
        missingEmail++;
        continue;
      }
      const normalizedEmail = canonicalEmail(user.email);
      if (collisions.has(normalizedEmail)) {
        collisionSkipped++;
        continue;
      }
      if (user.normalizedEmail === normalizedEmail) {
        unchanged++;
        continue;
      }
      eligible++;
      if (!dryRun) {
        await ctx.db.patch(user._id, { normalizedEmail });
        updated++;
      }
    }

    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
      eligible,
      updated,
      unchanged,
      missingEmail,
      collisionSkipped,
    };
  },
});

/**
 * Populate normalizedEmail without guessing through ambiguous identities.
 * Every canonical inbox claimed by more than one user is skipped as a group.
 *
 * Orchestrated like the storage audit in convex/cleanup.ts: collision
 * detection needs a global view of every claim, so it reads bounded claim
 * pages from an action instead of collecting the whole users table in one
 * transaction. Defaults to dry-run.
 */
export const backfillNormalizedEmails = internalAction({
  args: {
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { dryRun = true }) => {
    const claims = new Map<string, Set<string>>();
    let cursor: string | undefined;
    let claimPages = 0;
    for (;;) {
      const page: {
        continueCursor: string;
        isDone: boolean;
        claims: { userId: Id<'users'>; keys: string[] }[];
      } = await ctx.runQuery(internal.dataMaintenance.collectEmailClaimsPage, { cursor });
      claimPages++;
      for (const claim of page.claims) {
        for (const key of claim.keys) {
          const ids = claims.get(key) ?? new Set<string>();
          ids.add(claim.userId.toString());
          claims.set(key, ids);
        }
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
    }

    const collisionKeys = [
      ...new Set([...claims.entries()].filter(([, userIds]) => userIds.size > 1).map(([normalized]) => normalized)),
    ];
    const collisionUsers = new Set<string>();
    for (const key of collisionKeys) {
      for (const userId of claims.get(key) ?? []) collisionUsers.add(userId);
    }

    const totals = { scanned: 0, eligible: 0, updated: 0, unchanged: 0, missingEmail: 0, collisionSkipped: 0 };
    const writePages = await walkPages(totals, (cursor): Promise<WalkedPage<keyof typeof totals>> =>
      ctx.runMutation(internal.dataMaintenance.backfillNormalizedEmailsPage, { cursor, dryRun, collisionKeys }),
    );

    return {
      dryRun,
      claimPages,
      writePages,
      ...totals,
      collisionGroups: collisionKeys.length,
      collisionUsers: collisionUsers.size,
    };
  },
});

/** One bounded write page of `backfillCanonicalEmailKeys`. */
export const backfillCanonicalEmailKeysPage = internalMutation({
  args: { cursor: v.optional(v.string()), dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { cursor, dryRun = true }) => {
    const page = await ctx.db.query('users').paginate({ cursor: cursor ?? null, numItems: 100 });
    let unchanged = 0;
    let eligible = 0;
    let updated = 0;
    for (const user of page.page) {
      const canonicalEmailKey = canonicalEmailKeyFor(user);
      if (user.canonicalEmailKey === canonicalEmailKey) {
        unchanged++;
        continue;
      }
      eligible++;
      if (!dryRun) {
        await ctx.db.patch(user._id, { canonicalEmailKey });
        updated++;
      }
    }
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
      eligible,
      updated,
      unchanged,
    };
  },
});

/**
 * Fill `users.canonicalEmailKey` (the index behind admin canonical lookups)
 * on rows written before it existed. Keys are not unique, so collision rows
 * get one too. Paginated from an action; defaults to dry-run.
 */
export const backfillCanonicalEmailKeys = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun = true }) => {
    const totals = { scanned: 0, eligible: 0, updated: 0, unchanged: 0 };
    const pages = await walkPages(totals, (cursor): Promise<WalkedPage<keyof typeof totals>> =>
      ctx.runMutation(internal.dataMaintenance.backfillCanonicalEmailKeysPage, { cursor, dryRun }),
    );
    return { dryRun, pages, ...totals };
  },
});

/**
 * One bounded write page of `backfillVoiceChargedSeconds`. Run it only through
 * that action: the seeded marker it sets on the last page means "every call
 * was seen", which holds only when the pages were walked from the start in
 * one pass, never for a page called on its own with a later cursor.
 */
export const backfillVoiceChargedSecondsPage = internalMutation({
  args: { cursor: v.optional(v.string()), dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { cursor, dryRun = true }) => {
    // Call documents carry transcripts: the table's batch size keeps a page under the read limit.
    const page = await ctx.db
      .query('voiceInterviewSessions')
      .paginate({ cursor: cursor ?? null, numItems: batchSizeOf('voiceInterviewSessions', 50) });
    let eligible = 0;
    let updated = 0;
    let seconds = 0;
    for (const session of page.page) {
      // Open calls are added when they settle; counted ones already are.
      if (session.status !== 'ended' || session.countedInChargedSeconds) continue;
      eligible++;
      seconds += session.usedSeconds ?? 0;
      if (!dryRun) {
        await ctx.db.patch(session._id, { countedInChargedSeconds: true });
        await addSettledSeconds(ctx, session.userId, session.usedSeconds ?? 0);
        updated++;
      }
    }
    let seeded = false;
    if (page.isDone && !dryRun) {
      const marker = await ctx.db
        .query('tableCounts')
        .withIndex('by_tableName', (q) => q.eq('tableName', VOICE_CHARGED_SECONDS_SEEDED))
        .first();
      if (!marker)
        await ctx.db.insert('tableCounts', {
          tableName: VOICE_CHARGED_SECONDS_SEEDED,
          count: 1,
          updatedAt: Date.now(),
        });
      seeded = true;
    }
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
      eligible,
      updated,
      seconds,
      seeded,
    };
  },
});

/**
 * Seed each user's lifetime voice-seconds counter (`lib/voiceChargedSeconds.ts`)
 * with the calls settled before it existed. Each call is added once and marked,
 * so a rerun or a call settling meanwhile is never counted twice; the last
 * page sets the seeded marker the admin users list waits for. Paginated from
 * an action; defaults to dry-run.
 */
export const backfillVoiceChargedSeconds = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun = true }) => {
    const totals = { scanned: 0, eligible: 0, updated: 0, seconds: 0 };
    let seeded = false;
    const pages = await walkPages(totals, async (cursor): Promise<WalkedPage<keyof typeof totals>> => {
      const page = await ctx.runMutation(internal.dataMaintenance.backfillVoiceChargedSecondsPage, { cursor, dryRun });
      seeded = page.seeded;
      return page;
    });
    return { dryRun, pages, seeded, ...totals };
  },
});

/**
 * Clear only jobApplicationId values whose target no longer exists. Cross-user
 * links are reported but deliberately not changed automatically.
 */
export const repairDanglingJobApplicationReferences = internalMutation({
  args: {
    tableName: referenceTableValidator,
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { tableName, cursor, dryRun = true }) => {
    const page = await ctx.db.query(tableName).paginate({ cursor: cursor ?? null, numItems: 100 });
    let linked = 0;
    let dangling = 0;
    let crossOwner = 0;
    let cleared = 0;

    for (const row of page.page) {
      if (!row.jobApplicationId) continue;
      linked++;
      const jobApplication = await ctx.db.get(row.jobApplicationId);
      if (!jobApplication) {
        dangling++;
        if (!dryRun) {
          await ctx.db.patch(row._id, { jobApplicationId: undefined });
          cleared++;
        }
        continue;
      }
      if (jobApplication.userId !== row.userId) {
        crossOwner++;
      }
    }

    return {
      tableName,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      dryRun,
      scanned: page.page.length,
      linked,
      dangling,
      crossOwner,
      cleared,
    };
  },
});

/**
 * Clear profileImageId only when the referenced blob is already absent.
 * The user-visible image is already unavailable in this state; removing the
 * dangling pointer restores storage consistency without deleting a blob or
 * exposing the affected user's identity.
 */
export const repairMissingUserProfileImageReferences = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { cursor, dryRun = true }) => {
    const page = await ctx.db.query('users').paginate({
      cursor: cursor ?? null,
      numItems: 100,
    });
    let referenced = 0;
    let missing = 0;
    let cleared = 0;

    for (const user of page.page) {
      if (!user.profileImageId) continue;
      referenced++;
      const storageUrl = await ctx.storage.getUrl(user.profileImageId);
      if (storageUrl) continue;
      missing++;
      if (!dryRun) {
        await ctx.db.patch(user._id, { profileImageId: undefined });
        cleared++;
      }
    }

    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      dryRun,
      scanned: page.page.length,
      referenced,
      missing,
      cleared,
    };
  },
});

async function loadEphemeralStoragePage(
  ctx: MutationCtx,
  tableName: EphemeralStorageTable,
  cursor: string | undefined,
) {
  const page = await ctx.db.query(tableName).paginate({ cursor: cursor ?? null, numItems: 100 });
  return {
    ...page,
    page: page.page.flatMap((row) => storageIdsIn(tableName, row).map((storageId) => ({ rowId: row._id, storageId }))),
  };
}

/**
 * Remove only technical metadata whose storage blob is already absent.
 * ttsCache rows are regenerable public-question cache entries; audioOwners
 * rows are authorization claims that cannot authorize a missing blob.
 */
export const repairMissingEphemeralStorageReferences = internalMutation({
  args: {
    tableName: ephemeralStorageTableValidator,
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { tableName, cursor, dryRun = true }) => {
    const page = await loadEphemeralStoragePage(ctx, tableName, cursor);
    let missing = 0;
    let deleted = 0;

    for (const row of page.page) {
      const storageUrl = await ctx.storage.getUrl(row.storageId);
      if (storageUrl) continue;
      missing++;
      if (!dryRun) {
        await ctx.db.delete(row.rowId);
        deleted++;
      }
    }

    return {
      tableName,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      dryRun,
      scanned: page.page.length,
      missing,
      deleted,
    };
  },
});

/** Far above the rows one email can have in a newsletter table. */
const MAX_ROWS_PER_EMAIL = 1000;

/**
 * The newsletter tables have no account column, so their email sources never
 * read the account id; `AccountSource.find` still asks for one.
 */
const NO_ACCOUNT = undefined as unknown as Id<'users'>;

/**
 * Erase every newsletter record for one email: the subscriber row and its
 * confirmation and unsubscribe tokens. Internal only (CLI / dashboard), for
 * GDPR erasure requests and test residue. `dryRun` (default true) reports
 * what would be deleted without touching anything.
 */
export const eraseNewsletterSubscriber = internalMutation({
  args: { email: v.string(), dryRun: v.optional(v.boolean()) },
  returns: v.object({
    dryRun: v.boolean(),
    subscribers: v.number(),
    confirmTokens: v.number(),
    unsubscribeTokens: v.number(),
  }),
  handler: async (ctx, { email, dryRun = true }) => {
    const normalized = normalizeEmail(email);
    // The account erasure's own email sources for these tables, so both erase the same rows.
    const rowsOf = async (
      table: 'newsletterSubscribers' | 'newsletterConfirmTokens' | 'newsletterUnsubscribeTokens',
    ) => {
      const policy = policyFor(table);
      const sources = policy.kind === 'erase' ? policy.sources.filter((source) => source.by === 'email') : [];
      const found = (
        await Promise.all(
          sources.map((source) => source.find(ctx.db, normalized, NO_ACCOUNT).take(MAX_ROWS_PER_EMAIL + 1)),
        )
      ).flat() as Array<{ _id: Id<typeof table> }>;
      // Erasing part of them and reporting success would leave the rest behind.
      if (found.length > MAX_ROWS_PER_EMAIL) {
        throw new Error(`More than ${MAX_ROWS_PER_EMAIL} ${table} rows for this email; nothing was erased`);
      }
      return found;
    };
    const [subscribers, confirmTokens, unsubscribeTokens] = await Promise.all([
      rowsOf('newsletterSubscribers'),
      rowsOf('newsletterConfirmTokens'),
      rowsOf('newsletterUnsubscribeTokens'),
    ]);
    if (!dryRun) {
      for (const row of [...subscribers, ...confirmTokens, ...unsubscribeTokens]) await ctx.db.delete(row._id);
      console.log(`[dataMaintenance] erased newsletter records for one email`, {
        subscribers: subscribers.length,
        confirmTokens: confirmTokens.length,
        unsubscribeTokens: unsubscribeTokens.length,
      });
    }
    return {
      dryRun,
      subscribers: subscribers.length,
      confirmTokens: confirmTokens.length,
      unsubscribeTokens: unsubscribeTokens.length,
    };
  },
});

/**
 * Expand phase of `jobApplicationDetails` (docs/decisions/0016-job-application-details.md):
 * copy the legacy job description and notes of one page of applications into
 * their details row and set `hasJobDescription`. Copies only, never clears a
 * legacy field. Idempotent and resumable: an application that has a details
 * row is never copied again (the write path keeps that row current), so a
 * rerun, or a page repeated after a failure, finds `eligible: 0`. Pass
 * `continueCursor` back until `isDone`. Defaults to dry-run.
 */
export const backfillJobApplicationDetails = internalMutation({
  args: { cursor: v.optional(v.string()), dryRun: v.optional(v.boolean()) },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    dryRun: v.boolean(),
    scanned: v.number(),
    eligible: v.number(),
    copied: v.number(),
    flagged: v.number(),
  }),
  handler: async (ctx, { cursor, dryRun = true }) => {
    const page = await ctx.db.query('jobApplications').paginate({
      cursor: cursor ?? null,
      numItems: DETAILS_BACKFILL_PAGE_SIZE,
    });
    const now = Date.now();
    let eligible = 0;
    let copied = 0;
    let flagged = 0;
    for (const job of page.page) {
      const details = await loadDetailsRow(ctx, job);
      const copy = details === null && hasText(textOf(job));
      const flag = job.hasJobDescription === undefined;
      if (!copy && !flag) continue;
      eligible++;
      if (dryRun) continue;
      const text = details ? textOf(details) : textOf(job);
      if (copy) {
        await storeDetailsRow(ctx, job, null, text, now);
        copied++;
      }
      if (flag) {
        await ctx.db.patch(job._id, { hasJobDescription: Boolean(text.jobDescription?.trim()) });
        flagged++;
      }
    }
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      dryRun,
      scanned: page.page.length,
      eligible,
      copied,
      flagged,
    };
  },
});
