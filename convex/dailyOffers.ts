import { ConvexError, v, type Infer } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { getAuthUserId } from './auth';
import { insertJobApplication } from './lib/jobApplicationWrite';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { feedUrl, parseFeed } from './lib/dailyOffers/ats';
import { canUseDailyOffers, dailyOffersEnabled, madridDay } from './lib/dailyOffers/gate';
import {
  companyKey,
  isExcluded,
  isWorkableRegion,
  normalize,
  pickDailyOffers,
  scoreOffer,
  type MatchCriteria,
  type OfferCandidate,
} from './lib/dailyOffers/ranking';
import { activeSources } from './lib/dailyOffers/sources';
import {
  atsProviderValidator,
  dailyOfferDiscardReasonValidator,
  dailyOfferStatusValidator,
  parsedPostingValidator,
  postingWorkModeValidator,
} from './lib/dailyOffers/validators';
import { JOB_APPLICATION_TEXT_LIMITS } from './lib/jobApplicationValidation';
import { DAY_MS } from './lib/time';
import { mapWithConcurrency } from './lib/concurrency';
import { retentionDaysOf } from './lib/tables';
import { requireOwned } from './lib/ownership';

/**
 * "5 offers a day". A daily job reads the curated
 * employers' public ATS boards, then proposes each user up to five ads that
 * match their target roles. The user approves (saved to the tracker) or
 * discards with a reason, offer by offer. Nothing is ever sent to an employer:
 * the user applies on the employer's own page.
 */

/** Offers proposed in this window are never proposed again. */
const HISTORY_DAYS = 90;
/** An employer the user applied to in this window is skipped. */
const RECENT_APPLICATION_DAYS = 30;
/** Hard cap on approvals, whatever the number of days left pending. */
const MAX_APPROVALS_PER_DAY = 10;
/** Search hits read per target role (light docs, no description); room for flooded boards. */
const CANDIDATES_PER_ROLE = 256;
/** Ads whose description is read for keyword scoring. */
const SHORTLIST = 25;
const POSTINGS_PER_SYNC = 40;
const FEED_TIMEOUT_MS = 15_000;
/** Boards read at the same time by the daily ingest. */
const FEED_CONCURRENCY = 4;
/** Convex's array argument limit: `closeUnseen` gets the feed's ids in one array. */
const MAX_FEED_POSTINGS = 8192;
/** Open ads checked per `closeUnseen` call. */
const CLOSE_PAGE = 500;
const MAX_FEED_CHARS = 20 * 1024 * 1024;
/** Shortlist slots one employer may take, so a flooded board cannot crowd out the others. */
const SHORTLIST_PER_COMPANY = 3;
const USERS_PER_BATCH = 100;
const CLEANUP_BATCH = 100;
/** Closed ads are kept a month in case a pick still links to them. */
const CLOSED_POSTING_RETENTION_MS = retentionDaysOf('jobPostings') * DAY_MS;
/** Picks are user data. */
const PICK_RETENTION_MS = retentionDaysOf('dailyOfferPicks') * DAY_MS;
const MAX_DISCARD_NOTE = 500;

// ── Ingest ────────────────────────────────────────────────────────────────

/** Upsert one employer's ads. Run in chunks by `ingestAll`. */
export const syncPostings = internalMutation({
  args: {
    provider: atsProviderValidator,
    board: v.string(),
    company: v.string(),
    seenAt: v.number(),
    postings: v.array(parsedPostingValidator),
  },
  handler: async (ctx, { provider, board, company, seenAt, postings }) => {
    for (const { description, ...ad } of postings) {
      const existing = await ctx.db
        .query('jobPostings')
        .withIndex('by_source_external', (q) =>
          q.eq('provider', provider).eq('board', board).eq('externalId', ad.externalId),
        )
        .unique();
      if (existing) {
        // Unchanged ads are not written: a daily patch of every ad would rewrite
        // the table and its search index for nothing. `closeUnseen` closes the
        // ads missing from the feed by id, so `lastSeenAt` need not be refreshed.
        if (postingChanged(existing, ad, company)) {
          await ctx.db.patch(existing._id, { ...ad, company, open: true, lastSeenAt: seenAt });
        }
        const details = await ctx.db
          .query('jobPostingDetails')
          .withIndex('by_posting', (q) => q.eq('postingId', existing._id))
          .unique();
        if (!details) await ctx.db.insert('jobPostingDetails', { postingId: existing._id, description });
        else if (details.description !== description) await ctx.db.patch(details._id, { description });
      } else {
        const postingId = await ctx.db.insert('jobPostings', {
          provider,
          board,
          company,
          ...ad,
          open: true,
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
        });
        await ctx.db.insert('jobPostingDetails', { postingId, description });
      }
    }
  },
});

type PostingFields = Omit<Infer<typeof parsedPostingValidator>, 'description'>;

/** Whether a re-read ad differs from the stored one (or was closed and is back). */
function postingChanged(existing: Doc<'jobPostings'>, ad: PostingFields, company: string): boolean {
  return (
    !existing.open ||
    existing.company !== company ||
    existing.title !== ad.title ||
    existing.location !== ad.location ||
    existing.workMode !== ad.workMode ||
    existing.applyUrl !== ad.applyUrl ||
    existing.postedAt !== ad.postedAt
  );
}

/**
 * Close the employer's open ads that were not in today's feed (`seen` holds the
 * feed's external ids). Closing stamps `lastSeenAt`, so the closed-ad retention
 * counts from the day the ad was found gone. One page per call; the caller
 * loops on `continueCursor`.
 */
export const closeUnseen = internalMutation({
  args: {
    provider: atsProviderValidator,
    board: v.string(),
    seen: v.array(v.string()),
    closedAt: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({ isDone: v.boolean(), continueCursor: v.string() }),
  handler: async (ctx, { provider, board, seen, closedAt, cursor }) => {
    const keep = new Set(seen);
    const page = await ctx.db
      .query('jobPostings')
      .withIndex('by_source_open', (q) => q.eq('provider', provider).eq('board', board).eq('open', true))
      .paginate({ numItems: CLOSE_PAGE, cursor: cursor ?? null });
    for (const posting of page.page) {
      if (!keep.has(posting.externalId)) await ctx.db.patch(posting._id, { open: false, lastSeenAt: closedAt });
    }
    return { isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/**
 * Close the open ads of boards no longer read (removed from the list or
 * switched off by env). Like `closeUnseen`, closing stamps `lastSeenAt`, so the
 * month of closed-ad retention counts from the close: an unchanged ad's
 * `lastSeenAt` can be months old.
 */
export const closeInactiveSources = internalMutation({
  args: { active: v.array(v.string()), closedAt: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { active, closedAt, cursor }) => {
    const keep = new Set(active);
    const page = await ctx.db
      .query('jobPostings')
      .withIndex('by_open_lastSeen', (q) => q.eq('open', true))
      .paginate({ numItems: 500, cursor: cursor ?? null });
    for (const posting of page.page) {
      if (!keep.has(`${posting.provider}/${posting.board}`)) {
        await ctx.db.patch(posting._id, { open: false, lastSeenAt: closedAt });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.dailyOffers.closeInactiveSources, {
        active,
        closedAt,
        cursor: page.continueCursor,
      });
    }
  },
});

async function fetchFeed(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'TOPTECH daily offers (+https://www.toptech.es)' },
    redirect: 'error',
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (Number(response.headers.get('content-length') ?? 0) > MAX_FEED_CHARS) throw new Error('Feed too large');
  const body = await response.text();
  if (body.length > MAX_FEED_CHARS) throw new Error('Feed too large');
  return JSON.parse(body);
}

/** Daily: read every curated board, then propose the day's offers. Fails closed behind the gate. */
export const ingestAll = internalAction({
  args: {},
  handler: async (ctx) => {
    if (!dailyOffersEnabled()) return { skipped: true };
    const runStartedAt = Date.now();
    const sources = activeSources();
    // Boards are read FEED_CONCURRENCY at a time: one slow board (15 s timeout)
    // no longer delays all the others. Each board keeps its own error handling.
    const outcomes = await mapWithConcurrency(sources, FEED_CONCURRENCY, async (source) => {
      try {
        const postings = parseFeed(source, await fetchFeed(feedUrl(source))).filter((p) =>
          isWorkableRegion(p.location, p.workMode),
        );
        // Checked before any write, so an oversized board fails closed like any other failure.
        if (postings.length > MAX_FEED_POSTINGS) {
          throw new Error(`Feed has ${postings.length} ads, over the ${MAX_FEED_POSTINGS} one run can track`);
        }
        for (let i = 0; i < postings.length; i += POSTINGS_PER_SYNC) {
          await ctx.runMutation(internal.dailyOffers.syncPostings, {
            provider: source.provider,
            board: source.board,
            company: source.company,
            seenAt: runStartedAt,
            postings: postings.slice(i, i + POSTINGS_PER_SYNC),
          });
        }
        const seen = postings.map((p) => p.externalId);
        let cursor: string | null = null;
        for (;;) {
          const page: { isDone: boolean; continueCursor: string } = await ctx.runMutation(
            internal.dailyOffers.closeUnseen,
            { provider: source.provider, board: source.board, seen, closedAt: runStartedAt, cursor },
          );
          if (page.isDone) break;
          cursor = page.continueCursor;
        }
        return true;
      } catch (error) {
        // A failing board (HTTP error or unexpected shape) keeps yesterday's ads open.
        console.warn(`daily offers: ${source.provider}/${source.board} failed: ${(error as Error).message}`);
        return false;
      }
    });
    const failed = outcomes.filter((ok) => !ok).length;
    await ctx.runMutation(internal.dailyOffers.closeInactiveSources, {
      active: sources.map((source) => `${source.provider}/${source.board}`),
      closedAt: runStartedAt,
    });
    await ctx.scheduler.runAfter(0, internal.dailyOffers.generateBatch, { day: madridDay(runStartedAt) });
    return { sources: sources.length, failed };
  },
});

// ── Proposals ─────────────────────────────────────────────────────────────

async function matchCriteria(ctx: QueryCtx, userId: Id<'users'>): Promise<MatchCriteria> {
  const roles = await ctx.db
    .query('targetRoles')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(10);
  const latestMap = await ctx.db
    .query('selfMaps')
    .withIndex('by_user_created', (q) => q.eq('userId', userId))
    .order('desc')
    .first();
  return {
    roles: roles.map(({ title, atsKeywords }) => ({ title, atsKeywords })),
    workMode: latestMap?.preferences.workMode ?? 'any',
    location: latestMap?.preferences.location?.trim() || undefined,
  };
}

async function exclusions(ctx: QueryCtx, userId: Id<'users'>, day: string, now: number) {
  const since = madridDay(Date.parse(`${day}T12:00:00Z`) - HISTORY_DAYS * DAY_MS);
  const history = await ctx.db
    .query('dailyOfferPicks')
    .withIndex('by_user_day', (q) => q.eq('userId', userId).gte('day', since))
    .take(HISTORY_DAYS * 5 + 50);
  const excludeIds = new Set<string>(history.map((pick) => pick.postingId));
  const discarded = (...reasons: string[]) =>
    history.filter((pick) => pick.discardReason !== undefined && reasons.includes(pick.discardReason));
  const excludeCompanies = new Set(discarded('company').map((pick) => companyKey(pick.company)));
  const excludeTitles = new Set(discarded('role', 'seniority').map((pick) => normalize(pick.title)));
  const excludeLocations = new Set(
    discarded('location').flatMap((pick) => (pick.location ? [normalize(pick.location)] : [])),
  );
  const applications = await ctx.db
    .query('jobApplications')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .order('desc')
    .take(200);
  for (const application of applications) {
    if (application.createdAt >= now - RECENT_APPLICATION_DAYS * DAY_MS) {
      excludeCompanies.add(companyKey(application.company));
    }
  }
  return { excludeIds, excludeCompanies, excludeTitles, excludeLocations };
}

const asCandidate = (posting: Doc<'jobPostings'>, description = ''): OfferCandidate => ({
  id: posting._id,
  company: posting.company,
  title: posting.title,
  location: posting.location,
  workMode: posting.workMode,
  description,
  postedAt: posting.postedAt,
});

/** Propose up to five offers to one user for `day`. Idempotent per user and day. */
export const generateForUser = internalMutation({
  args: { userId: v.id('users'), day: v.string() },
  handler: async (ctx, { userId, day }) => {
    const already = await ctx.db
      .query('dailyOfferPicks')
      .withIndex('by_user_day', (q) => q.eq('userId', userId).eq('day', day))
      .first();
    if (already) return 0;
    const criteria = await matchCriteria(ctx, userId);
    if (criteria.roles.length === 0) return 0;
    const now = Date.now();
    const exclude = await exclusions(ctx, userId, day, now);

    const found = new Map<string, Doc<'jobPostings'>>();
    const hitsPerRole = await Promise.all(
      criteria.roles.map((role) =>
        ctx.db
          .query('jobPostings')
          .withSearchIndex('search_title', (q) => q.search('title', role.title).eq('open', true))
          .take(CANDIDATES_PER_ROLE),
      ),
    );
    for (const hits of hitsPerRole) for (const hit of hits) found.set(hit._id, hit);
    // Score on the title first, then read descriptions only for the shortlist.
    const ranked = [...found.values()]
      .filter((posting) => !isExcluded(asCandidate(posting), exclude))
      .map((posting) => ({ posting, match: scoreOffer(asCandidate(posting), criteria) }))
      .filter((entry) => entry.match !== null)
      .sort((a, b) => b.match!.score - a.match!.score);
    const perCompany = new Map<string, number>();
    const shortlist = ranked
      .filter(({ posting }) => {
        const key = companyKey(posting.company);
        const taken = perCompany.get(key) ?? 0;
        perCompany.set(key, taken + 1);
        return taken < SHORTLIST_PER_COMPANY;
      })
      .slice(0, SHORTLIST);
    const candidates: OfferCandidate[] = await Promise.all(
      shortlist.map(async ({ posting }) => {
        const details = await ctx.db
          .query('jobPostingDetails')
          .withIndex('by_posting', (q) => q.eq('postingId', posting._id))
          .unique();
        return asCandidate(posting, details?.description);
      }),
    );

    const picks = pickDailyOffers(candidates, criteria, exclude);
    for (const pick of picks) {
      const posting = found.get(pick.id)!;
      await ctx.db.insert('dailyOfferPicks', {
        userId,
        postingId: posting._id,
        day,
        company: posting.company,
        title: posting.title,
        location: posting.location,
        workMode: posting.workMode,
        applyUrl: posting.applyUrl,
        score: pick.score,
        matchedRole: pick.matchedRole,
        matchedKeywords: pick.matchedKeywords,
        status: 'proposed',
        createdAt: now,
      });
    }
    return picks.length;
  },
});

/** Walk the users with target roles in bounded batches and propose their offers. */
export const generateBatch = internalMutation({
  args: { day: v.string(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { day, cursor }) => {
    if (!dailyOffersEnabled()) return;
    const page = await ctx.db.query('targetRoles').paginate({ numItems: USERS_PER_BATCH, cursor: cursor ?? null });
    const userIds = new Set(page.page.map((role) => role.userId));
    for (const userId of userIds) {
      const user = await ctx.db.get(userId);
      if (user && canUseDailyOffers(user.email)) {
        await ctx.scheduler.runAfter(0, internal.dailyOffers.generateForUser, { userId, day });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.dailyOffers.generateBatch, { day, cursor: page.continueCursor });
    }
  },
});

// ── User surface (app and MCP) ────────────────────────────────────────────

async function allowedUser(ctx: QueryCtx, userId: Id<'users'>): Promise<boolean> {
  const user = await ctx.db.get(userId);
  return canUseDailyOffers(user?.email);
}

const offerView = v.object({
  _id: v.id('dailyOfferPicks'),
  company: v.string(),
  title: v.string(),
  location: v.optional(v.string()),
  workMode: v.optional(postingWorkModeValidator),
  applyUrl: v.string(),
  score: v.number(),
  matchedRole: v.string(),
  matchedKeywords: v.array(v.string()),
  status: dailyOfferStatusValidator,
  discardReason: v.optional(dailyOfferDiscardReasonValidator),
  jobApplicationId: v.optional(v.id('jobApplications')),
});

/** The latest day's offers. `null` signed out; `{ enabled: false }` when the gate hides the feature. */
export const listToday = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ enabled: v.literal(false) }),
    v.object({
      enabled: v.literal(true),
      day: v.union(v.string(), v.null()),
      hasTargetRoles: v.boolean(),
      offers: v.array(offerView),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    if (!(await allowedUser(ctx, userId))) return { enabled: false as const };
    const hasTargetRoles =
      (await ctx.db
        .query('targetRoles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first()) !== null;
    const latest = await ctx.db
      .query('dailyOfferPicks')
      .withIndex('by_user_day', (q) => q.eq('userId', userId))
      .order('desc')
      .first();
    if (!latest) return { enabled: true as const, day: null, hasTargetRoles, offers: [] };
    const picks = await ctx.db
      .query('dailyOfferPicks')
      .withIndex('by_user_day', (q) => q.eq('userId', userId).eq('day', latest.day))
      .take(10);
    picks.sort((a, b) => b.score - a.score);
    return {
      enabled: true as const,
      day: latest.day,
      hasTargetRoles,
      offers: picks.map((pick) => ({
        _id: pick._id,
        company: pick.company,
        title: pick.title,
        location: pick.location,
        workMode: pick.workMode,
        applyUrl: pick.applyUrl,
        score: pick.score,
        matchedRole: pick.matchedRole,
        matchedKeywords: pick.matchedKeywords,
        status: pick.status,
        discardReason: pick.discardReason,
        jobApplicationId: pick.jobApplicationId,
      })),
    };
  },
});

async function approvalsInLastDay(ctx: MutationCtx, userId: Id<'users'>, now: number): Promise<number> {
  const recent = await ctx.db
    .query('dailyOfferPicks')
    .withIndex('by_user_status_decided', (q) =>
      q
        .eq('userId', userId)
        .eq('status', 'approved')
        .gte('decidedAt', now - DAY_MS),
    )
    .take(MAX_APPROVALS_PER_DAY + 1);
  return recent.length;
}

/**
 * Approve (save the offer to the tracker as "saved", to prepare CV and letter)
 * or discard it with a reason. Each offer is decided once.
 */
export const decide = mutation({
  args: {
    pickId: v.id('dailyOfferPicks'),
    decision: v.union(v.literal('approve'), v.literal('discard')),
    reason: v.optional(dailyOfferDiscardReasonValidator),
    note: v.optional(v.string()),
  },
  returns: v.object({ jobApplicationId: v.union(v.id('jobApplications'), v.null()) }),
  handler: async (ctx, { pickId, decision, reason, note }) => {
    const userId = await requireAuthenticatedUser(ctx);
    if (!(await allowedUser(ctx, userId))) throw new ConvexError('Not found');
    const pick = await requireOwned(ctx, 'dailyOfferPicks', pickId, userId);
    if (pick.status !== 'proposed') throw new ConvexError({ code: 'ALREADY_DECIDED' });
    const now = Date.now();

    if (decision === 'discard') {
      if (!reason) throw new ConvexError({ code: 'REASON_REQUIRED' });
      const cleanNote = note?.trim().slice(0, MAX_DISCARD_NOTE) || undefined;
      await ctx.db.patch(pickId, {
        status: 'discarded',
        discardReason: reason,
        discardNote: cleanNote,
        decidedAt: now,
      });
      return { jobApplicationId: null };
    }

    if ((await approvalsInLastDay(ctx, userId, now)) >= MAX_APPROVALS_PER_DAY) {
      throw new ConvexError({ code: 'DAILY_LIMIT', limit: MAX_APPROVALS_PER_DAY });
    }
    const details = await ctx.db
      .query('jobPostingDetails')
      .withIndex('by_posting', (q) => q.eq('postingId', pick.postingId))
      .unique();
    const jobApplicationId = await insertJobApplication(ctx, userId, 'saved', {
      company: pick.company.slice(0, JOB_APPLICATION_TEXT_LIMITS.company),
      role: pick.title.slice(0, JOB_APPLICATION_TEXT_LIMITS.role),
      url: pick.applyUrl,
      location: pick.location?.slice(0, JOB_APPLICATION_TEXT_LIMITS.location),
      workMode: pick.workMode,
      jobDescription: details?.description.slice(0, JOB_APPLICATION_TEXT_LIMITS.jobDescription) || undefined,
      channel: 'company_site',
    });
    await ctx.db.patch(pickId, { status: 'approved', jobApplicationId, decidedAt: now });
    return { jobApplicationId };
  },
});

// ── Retention ─────────────────────────────────────────────────────────────

/** Daily: drop ads closed for a month and picks older than 180 days, in bounded batches. */
export const cleanupStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const closed = await ctx.db
      .query('jobPostings')
      .withIndex('by_open_lastSeen', (q) => q.eq('open', false).lt('lastSeenAt', now - CLOSED_POSTING_RETENTION_MS))
      .take(CLEANUP_BATCH);
    for (const posting of closed) {
      const details = await ctx.db
        .query('jobPostingDetails')
        .withIndex('by_posting', (q) => q.eq('postingId', posting._id))
        .collect();
      for (const row of details) await ctx.db.delete(row._id);
      await ctx.db.delete(posting._id);
    }
    const oldPicks = await ctx.db
      .query('dailyOfferPicks')
      .withIndex('by_created', (q) => q.lt('createdAt', now - PICK_RETENTION_MS))
      .take(CLEANUP_BATCH);
    for (const pick of oldPicks) await ctx.db.delete(pick._id);
    if (closed.length === CLEANUP_BATCH || oldPicks.length === CLEANUP_BATCH) {
      await ctx.scheduler.runAfter(0, internal.dailyOffers.cleanupStale, {});
    }
  },
});
